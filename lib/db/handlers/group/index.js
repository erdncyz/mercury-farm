import timeutil from '../../../util/timeutil.js'
import apiutil from '../../../util/apiutil.js'
import wireutil from '../../../wire/util.js'
import wire from '../../../wire/index.js'
import dbapi from '../../api.js'
import GroupsScheduler from './scheduler.js'
import {WireRouter} from '../../../wire/router.js'
import {GroupChangeMessage, GroupField, LeaveGroupMessage, UngroupMessage} from '../../../wire/wire.js'

class GroupChangeHandler {

    /** @type {GroupsScheduler} */
    // @ts-ignore
    scheduler
    isPrepared = false

    init(push, pushdev, channelRouter) {
        this.push = push
        this.pushdev = pushdev
        this.channelRouter = channelRouter
        this.isPrepared = !!this.push && !!this.pushdev && !!this.channelRouter
    }

    async initScheduler() {
        if (this.isPrepared) {
            this.scheduler = new GroupsScheduler()
            await this.scheduler.init()

            // A run whose time is over ends with the last test on its devices.
            this.channelRouter.on(wireutil.global, new WireRouter()
                .on(LeaveGroupMessage, () => this.scheduler.scheduleAllGroupsTasks())
                .handler())
        }
    }

    sendReleaseDeviceControl = (serial, channel) => {
        this.scheduler?.scheduleAllGroupsTasks()
        this.push.send([
            channel,
            wireutil.pack(UngroupMessage, {
                requirements: wireutil.toDeviceRequirements({
                    serial: {
                        value: serial,
                        match: 'exact'
                    }
                })})
        ])
    }

    sendGroupChange = (group, subscribers, isChangedDates, isChangedClass, isAddedUser, users, isAddedDevice, devices, action) => {
        this.scheduler?.scheduleAllGroupsTasks()

        const dates = group.dates.map(date => ({
            start: date.start.toJSON(),
            stop: date.stop.toJSON()
        }))

        this.pushdev.send([
            wireutil.global,
            wireutil.pack(GroupChangeMessage, {
                group: GroupField.create({
                    id: group.id,
                    name: group.name,
                    class: group.class,
                    privilege: group.privilege,
                    owner: group.owner,
                    dates: dates,
                    duration: group.duration,
                    repetitions: group.repetitions,
                    devices: group.devices,
                    users: group.users,
                    state: group.state,
                    isActive: group.isActive,
                    moderators: group.moderators,
                }),
                action: action,
                subscribers: subscribers,
                isChangedDates: isChangedDates,
                isChangedClass: isChangedClass,
                isAddedUser: isAddedUser,
                users: users,
                isAddedDevice: isAddedDevice,
                devices: devices,
                timeStamp: timeutil.now('nano')
            })
        ])
    }

    sendGroupUsersChange = (group, users, devices, isAdded, action) => {
        this.scheduler?.scheduleAllGroupsTasks()

        this.pushdev.send([
            wireutil.global,
            wireutil.envelope(new wire.GroupUserChangeMessage(
                users, isAdded, group.id
                , action === 'GroupDeletedLater'
                , devices
            ))
        ])
    }

    doUpdateDeviceOriginGroup = async(group, serial, signature) => {
        this.scheduler?.scheduleAllGroupsTasks()

        const result = await dbapi.updateDevicesOriginGroup(serial, group)
        if (result) {
            this.push.send([
                wireutil.global,
                wireutil.envelope(new wire.DeviceOriginGroupMessage(signature))
            ])
        }

        return result
    }

    doUpdateDevicesCurrentGroup = (group, devices = []) =>
        dbapi.updateDevicesCurrentGroup(devices, group)
            .then(() => this.scheduler?.scheduleAllGroupsTasks())

    doUpdateDevicesCurrentGroupFromOrigin = (group, devices = group.devices) =>
        dbapi.updateDevicesCurrentGroupFromOrigin(devices, group.id)
            .then(() => this.scheduler?.scheduleAllGroupsTasks())

    doUpdateDevicesOfGroup = (group) =>
        dbapi.updateDevicesOfGroup(group)
            .then(() => this.scheduler?.scheduleAllGroupsTasks())

    treatGroupUsersChange = (group, users, isAddedUser) => {
        this.scheduler?.scheduleAllGroupsTasks()

        if (!group.isActive && !apiutil.isRunning(group)) {
            return this.sendGroupUsersChange(group, users, [], isAddedUser, 'GroupUser(s)Updated')
        }
        return Promise.all(users?.map(async(email) => {
            const devices = await Promise.all(group.devices?.map(async(serial) => {
                const device = await dbapi.loadDeviceBySerial(serial)
                if (!device || device.group.id !== group.id) {
                    return null
                }
                if (!isAddedUser && device.owner?.email === email) {
                    await this.endSession(serial, device.channel, email)
                }
                return serial
            }))

            // The open pages of the user go by this: which devices they may take from now on.
            this.sendGroupUsersChange(
                group
                , [email]
                , devices.filter(d => !!d)
                , isAddedUser
                , 'GroupUser(s)Updated'
            )
        }))
    }

    /**
     * Takes the device from its user, and waits until it is free, at most five seconds.
     *
     * @returns {Promise<void>}
     */
    endSession = (serial, channel, email) => new Promise(resolve => {
        const listener = new WireRouter()
            .on(LeaveGroupMessage, (_, message) => {
                if (message.serial === serial && message.owner?.email === email) {
                    done()
                }
            })
            .handler()
        const done = () => {
            clearTimeout(timer)
            this.channelRouter.removeListener(wireutil.global, listener)
            resolve()
        }
        const timer = setTimeout(done, 5000)

        this.channelRouter.on(wireutil.global, listener)
        this.sendReleaseDeviceControl(serial, channel)
    })

    /** Devices were added to a booking or taken out of it. This matters at once if it is running. */
    treatGroupDevicesChange = async(group, devices, isAddedDevice) => {
        this.scheduler?.scheduleAllGroupsTasks()

        if (!isAddedDevice) {
            return this.doUpdateDevicesCurrentGroupFromOrigin(group, devices)
        }

        if (apiutil.isRunning(group)) {
            return this.doUpdateDevicesCurrentGroup(group, devices)
        }
    }

    treatGroupDeletion = (group) => {
        this.scheduler?.scheduleAllGroupsTasks()

        // "Later": first the pages of its users hear where its devices have gone.
        this.sendGroupUsersChange(group, group.users, [], false, 'GroupDeletedLater')
    }
}

// Temporary solution needed to avoid situations
// where a unit may not initialize the change handler,
// but use the db module. In this case, any methods of this handler
// do nothing and will not cause an error.
/** @type {GroupChangeHandler} */
export default new Proxy(new GroupChangeHandler(), {

    /** @param {string} prop */
    get(target, prop) {
        if (target.isPrepared || prop === 'init' || typeof target[prop] !== 'function') {
            return target[prop]
        }

        return () => {}
    }
})
