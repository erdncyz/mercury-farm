import * as apiutil from '../../../util/apiutil.js'
import * as Sentry from '@sentry/node'
import dbapi from '../../api.js'
import db from '../../index.js'
import logger from '../../../util/logger.js'

import _ from 'lodash'
import mongo from 'mongodb'
import BuildModel from '../../models/build/index.js'
import {isDeviceActiveForBuild} from '../../models/build/model.js'

const log = logger.createLogger('groups-scheduler')

/** The longest time a timer can wait for, almost 25 days. With a longer one it would not wait at all. */
const LONGEST_WAIT = 2 ** 31 - 1

export default class GroupsScheduler {

    /** @type {NodeJS.Timeout | undefined} */
    currentTimeout

    /** @type {NodeJS.Timeout | undefined} */
    lookAgain
    taskQueue = []
    scheduledTasks = new Map()

    /** @type {mongo.Collection<mongo.Document>} */
    // @ts-ignore
    groupsClient

    setScheduledTask({groupId, type, time = 0, job}) {
        if (Date.now() >= time) {
            return this.processTask({groupId, type, time, job})
        }

        const key = Symbol()
        this.scheduledTasks.set(key, {groupId, type, time, job})
        for (const i in this.taskQueue) {
            if (this.scheduledTasks.get(this.taskQueue[i])?.time > time) {
                // @ts-ignore
                this.taskQueue.push(key, ...this.taskQueue.splice(i, this.taskQueue.length - i))
                return
            }
        }
        this.taskQueue.push(key)
    }

    scheduleNextTask() {
        clearTimeout(this.currentTimeout)

        if (!this.taskQueue?.length || !this.scheduledTasks.size) {
            log.debug('No tasks to schedule')
            return
        }

        // The task stays in the queue until its time has come. What is planned meanwhile may begin with another one.
        const [key] = this.taskQueue
        const task = this.scheduledTasks.get(key)
        const delay = Math.max(0, task.time - Date.now())
        if (delay > LONGEST_WAIT) {
            this.currentTimeout = setTimeout(() => this.scheduleNextTask(), LONGEST_WAIT)
            return
        }

        log.info(
            `Scheduling next task ${
                task.type
            } for group ${
                task.groupId
            } in ${
                Math.floor(delay / 1000)
            }s`
        )

        // @ts-ignore
        this.currentTimeout = setTimeout(async() => {
            this.taskQueue = this.taskQueue.filter(other => other !== key)
            this.scheduledTasks.delete(key)

            await this.processTask(task)

            this.scheduleNextTask()
        }, delay)
    }

    async processTask(task) {
        try {
            const group = await dbapi.getGroup(task.groupId)
            if (!group) {
                return
            }

            log.info('Processing task %s for group %s "%s"', task.type, task.groupId, group.name)

            return await task.job(group)
        }
        catch (err) {
            Sentry.captureException(err)
            log.error('Error processing task %s for group %s: %s', task.type, task.groupId, err)
        }
    }

    processGroup(group) {
        if (!group.dates?.length) {
            log.warn(`Dates list is empty in group with id "${group.id}"`)
            return
        }

        const groupId = group.id
        const window = group.dates[0]

        if (apiutil.isOriginGroup(group.class)) {
            this.setScheduledTask({
                groupId, type: 'RENEW_GROUP_LIFETIME',
                time: window.stop.getTime(),
                job: this.updateOriginGroupLifetime
            })
            return
        }

        if (Date.now() < window.stop && !group.isActive) { // if not, then the next task onExpire will be executed immediately
            this.setScheduledTask({
                groupId, type: 'ACTIVATE_GROUP',
                time: window.start.getTime(),
                job: this.doBecomeActiveGroup
            })
        }

        this.setScheduledTask({
            groupId, type: 'HANDLE_EXPIRED_GROUP_WINDOW',
            time: window.stop.getTime(),
            job: this.endWindow
        })
    }

    genIndexesLoop = () => setTimeout(() => {
        dbapi.generateIndexes()
        this.genIndexesLoop()
    }, apiutil.ONE_HOUR * 8)

    doBecomeActiveGroup = (group) =>
        dbapi.updateUserGroup(group, {isActive: true})

    updateOriginGroupLifetime = (group) => {
        const now = Date.now()
        const [{start, stop}] = group.dates

        return dbapi.updateUserGroup(group, {
            dates: [{start: new Date(now), stop: new Date(now + Math.max(stop - start, apiutil.ONE_HOUR))}]
        })
    }

    /**
     * The devices go back when a repetition of a booking is over, and belong to it again from the next one on.
     * The last one ends the booking. Several are over at once if Mercury was off meanwhile.
     */
    endWindow = (group) => {
        const now = Date.now()
        const dates = group.dates.filter(({stop}) => now < stop)

        if (!dates.length) {
            return this.deleteGroupWhenAutomationInactive(group)
        }

        return dbapi.updateUserGroup(group, {
            dates,
            repetitions: dates.length - 1,
            duration: group.devices.length * (dates[0].stop - dates[0].start) * dates.length,
            isActive: group.isActive && dates[0].start <= now
        })
    }

    deleteUserGroup(group) {
        return dbapi.deleteUserGroup(group.id)
    }

    async deleteGroupWhenAutomationInactive(group) {
        const [devices, build] = await Promise.all([
            dbapi.loadDevicesBySerials(group.devices || []),
            BuildModel.getBuild(group.id)
        ])
        const now = Date.now()
        const hasActiveAutomation = Boolean(build) && devices.some(device =>
            isDeviceActiveForBuild(device, group.id, now)
        )

        if (!hasActiveAutomation) {
            return this.deleteUserGroup(group)
        }

        // The original stop time is an inactivity lease. ADB/WDA traffic can
        // keep that lease alive, so retain the transient group until the
        // provider emits LeaveGroupMessage after activity actually stops.
        // A provider that is gone emits nothing.
        clearTimeout(this.lookAgain)
        this.lookAgain = setTimeout(() => this.scheduleAllGroupsTasks(), apiutil.ONE_MN)
    }

    // Everybody who asks for a device changes the groups. So this does not wait for a quiet moment: a script
    // that asks every second for the next free device would keep the runs that are over from ending.
    scheduleAllGroupsTasks = _.throttle(() => Sentry.startSpan(
        {name: 'groups-engine scheduler'},
        async() => {
            try {
                const groups = await dbapi.getReadyGroupsOrderByIndex('startTime')
                this.scheduledTasks.clear()
                this.taskQueue = []

                await Promise.all(groups?.map((group) => this.processGroup(group)) || [])

                this.scheduleNextTask()
            }
            catch (err) {
                Sentry.captureException(err)
                log.error('Error loading groups and scheduling tasks: %s', err)
            }
        }), 3000, {leading: false})

    async init() {
        try {
            await db.connect()
            this.groupsClient = db.collection('groups')

            await dbapi.unlockBookingObjects()
            await this.scheduleAllGroupsTasks()
        }
        catch (err) {
            throw err
        }
    }

    async listen() {
        try {
            if (!this.groupsClient) {
                await this.init()
            }

            await this.setupChangeStream()
            this.genIndexesLoop()
        }
        catch (err) {
            throw err
        }
    }

    async setupChangeStream() {
        try {
            this.changeStream = this.groupsClient.watch()

            this.changeStream.on('change', async(change) => {
                log.info('Detected change in groups collection: %s', change.operationType)

                // Reload all groups and reschedule
                await this.scheduleAllGroupsTasks()
            })

            this.changeStream.on('error', (error) => {
                Sentry.captureException(error)
                log.error('Error in change stream: %s', error)
            })

            this.changeStream.on('close', () => {
                log.warn('Change stream closed, attempting to reconnect')
                setTimeout(this.setupChangeStream, 5000)
            })

            log.info('MongoDB change stream set up successfully')
        }
        catch (err) {
            Sentry.captureException(err)
            log.error('Error setting up change stream: %s', err)

            setTimeout(this.setupChangeStream, 5000)
        }
    }
}
