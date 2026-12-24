import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import {
    AutomationAliveMessage,
    AutoGroupMessage,
    BookDeviceMessage,
    DeviceBookedMessage,
    DevicePresentMessage,
    DeviceStatusChange,
    GroupMessage,
    JoinGroupMessage,
    LeaveGroupMessage, UngroupMessage
} from '../../../wire/wire.js'
import wireutil from '../../../wire/util.js'
import * as grouputil from '../../../util/grouputil.js'
import lifecycle from '../../../util/lifecycle.js'
import * as apiutil from '../../../util/apiutil.js'
import solo from './solo.js'
import router from '../support/router.js'
import push from '../support/push.js'
import sub from '../support/sub.js'
import channels from '../support/channels.js'
import EventEmitter from 'events'

// Keep in sync with AUTOMATION_ALIVE_INTERVAL in db/models/build/model.js.
const AUTOMATION_ALIVE_INTERVAL = 30 * 1000

interface GroupState {
    email: string
    name: string
    group: string
}

type ADBKey = string
type ADBPublicKey = string
type Joined = boolean

interface GroupEvents {
    join: [GroupState, ADBKey[], ADBPublicKey[]]
    leave: [GroupState | null]
    autojoin: [ADBKey, Joined]
}

export default syrup.serial()
    .dependency(solo)
    .dependency(router)
    .dependency(push)
    .dependency(sub)
    .dependency(channels)
    .define(async(options, solo, router, push, sub, channels) => {
        const log = logger.createLogger('base-device:plugins:group')

        const plugin = new class GroupManager extends EventEmitter<GroupEvents> {
            private currentGroup: GroupState | null = null
            private currentUsage: string | null = null
            private onlyBooked = false // The session began with a booking, and nobody opened the device since.
            private aliveTimer: ReturnType<typeof setInterval> | null = null

            // Lets the server keep the automation run active for as long as this
            // device is actually in the run's group, independent of the owner
            // stored in the DB.
            private syncAutomationAlive = () => {
                if (!this.currentGroup || !this.isAutomation()) {
                    if (this.aliveTimer) {
                        clearInterval(this.aliveTimer)
                        this.aliveTimer = null
                    }
                    return
                }

                if (this.aliveTimer) {
                    return
                }

                const sendAlive = () => {
                    if (this.currentGroup) {
                        push.send([
                            wireutil.global,
                            wireutil.pack(AutomationAliveMessage, {
                                serial: options.serial,
                                group: this.currentGroup.group
                            })
                        ])
                    }
                }
                sendAlive()
                this.aliveTimer = setInterval(sendAlive, AUTOMATION_ALIVE_INTERVAL)
            }

            stopAutomationAlive = () => {
                if (this.aliveTimer) {
                    clearInterval(this.aliveTimer)
                    this.aliveTimer = null
                }
            }

            keepalive = () => {
                if (this.currentGroup) {
                    channels.keepalive(this.currentGroup.group)
                }
            }

            get = async() => {
                if (!this.currentGroup) {
                    throw new grouputil.NoGroupError()
                    return
                }

                return this.currentGroup
            }

            ownsChannel = (channel: string) => this.currentGroup?.group === channel

            isAutomation = () => this.currentUsage === 'automation'

            // Without a booking the device goes back to the others after a few idle minutes.
            book = async(owner: GroupState, duration: number, keys: ADBKey[], publicKeys: ADBPublicKey[] = []) => {
                if (!this.currentGroup && duration) {
                    await this.join(owner, undefined, undefined, keys, publicKeys)
                    this.onlyBooked = true
                }

                if (!this.currentGroup) {
                    return null
                }

                if (this.currentGroup.email !== owner.email) {
                    throw new grouputil.AlreadyGroupedError()
                }

                if (!duration && this.onlyBooked) {
                    return this.leave('ungroup_request')
                }

                log.info('Booked for %s ms', duration)
                channels.hold(this.currentGroup.group, duration)
                this.tellBooking(duration)

                return this.currentGroup
            }

            join = async(
                newGroup: GroupState,
                timeout: number | undefined,
                usage: string | undefined,
                keys: ADBKey[],
                publicKeys: ADBPublicKey[] = []
            ) => {
                try {
                    if (!newGroup?.group) {
                        throw new Error(`New group is not valid: ${JSON.stringify(newGroup)}`)
                    }

                    if (!!this.currentGroup?.group) { // if device in group
                        if (this.currentGroup.group !== newGroup.group) { // and is not same
                            log.error(`Cannot join group ${JSON.stringify(newGroup)} since this device is in group ${JSON.stringify(this.currentGroup)}`)
                            throw new grouputil.AlreadyGroupedError()
                        }

                        this.onlyBooked = false

                        if (usage) {
                            this.currentUsage = usage
                            this.syncAutomationAlive()
                        }

                        log.info('Update timeout for %s', apiutil.QUARTER_MINUTES)
                        channels.updateTimeout(this.currentGroup.group, apiutil.QUARTER_MINUTES)

                        const newTimeout = channels.getTimeout(this.currentGroup.group)
                        push.send([
                            wireutil.global,
                            wireutil.pack(DeviceStatusChange, {
                                serial: options.serial,
                                timeout: newTimeout || undefined
                            })
                        ])

                        return this.currentGroup
                    }

                    this.currentGroup = newGroup
                    this.currentUsage = usage || null

                    log.important('Now owned by "%s"', this.currentGroup.email)
                    log.important('Device now in group "%s"', this.currentGroup.name)
                    log.info(`Rent time is ${timeout}`)
                    log.info('Subscribing to group channel "%s"', this.currentGroup.group)

                    channels.register(this.currentGroup.group, {
                        timeout: timeout || options.groupTimeout,
                        alias: solo.channel
                    })

                    sub.subscribe(this.currentGroup.group)
                    plugin.emit('join', this.currentGroup, keys, publicKeys)

                    this.tellUser(timeout)
                    this.syncAutomationAlive()

                    return this.currentGroup
                }
                catch (err: any) {
                    log.error(`Failed to join group ${JSON.stringify(newGroup)}, Error: %s`, err?.message)
                    // Let the GroupMessage/AutoGroupMessage handlers reply with a failure
                    // instead of confirming a join to a device owned by someone else.
                    if (err instanceof grouputil.AlreadyGroupedError) {
                        throw err
                    }
                    return this.currentGroup
                }
            }

            private tellUser = (timeout?: number) => {
                push.send([
                    wireutil.global,
                    wireutil.pack(JoinGroupMessage, {
                        serial: options.serial,
                        owner: this.currentGroup!,
                        usage: this.currentUsage || undefined,
                        timeout
                    })
                ])
            }

            // The farm ends the session of a device that it has not heard of for a while. Here it has
            // gone on: without this the device would look free, and turn everybody away.
            tellSession = () => {
                if (!this.currentGroup) {
                    return
                }

                const {email, group} = this.currentGroup
                const booked = channels.getHold(group)
                log.info('Still owned by "%s" after a break in the connection', email)
                this.tellUser(booked ? undefined : channels.getTimeout(group) || undefined)
                if (booked) {
                    this.tellBooking(booked)
                }
            }

            private tellBooking = (duration: number) => {
                push.send([
                    wireutil.global,
                    wireutil.pack(DeviceBookedMessage, {serial: options.serial, duration})
                ])
            }

            leave = async(reason: string) => {
                if (!this.currentGroup) {
                    throw new grouputil.NoGroupError()
                }

                log.important('No longer owned by "%s"', this.currentGroup.email)
                log.info('Unsubscribing from group channel "%s"', this.currentGroup.group)

                push.send([
                    wireutil.global,
                    wireutil.pack(LeaveGroupMessage, {
                        serial: options.serial,
                        owner: this.currentGroup,
                        reason
                    })
                ])

                this.stopAutomationAlive()
                channels.unregister(this.currentGroup.group)
                sub.unsubscribe(this.currentGroup.group)

                this.currentGroup = null
                this.currentUsage = null
                this.onlyBooked = false
                plugin.emit('leave', this.currentGroup)
                return this.currentGroup
            }

            beforeActionCheck =
                async(message: any) => true

            // Set that for custom checks before GroupMessage/UngroupMessage processed (optional)
            setCheckBeforeAction =
                (cb: (message: any) => Promise<boolean>) => {
                    this.beforeActionCheck = cb
                }

            checkBeforeAction =
                (msgName: string, message: any, channel: string, reply: ReturnType<typeof wireutil.reply>) =>
                    this.beforeActionCheck(message)
                        .catch((err: any) => {
                            log.error('Error before processing %s: %s', msgName, err?.message)
                            push.send([
                                channel,
                                reply.fail(err.message)
                            ])

                            return false
                        })
        }()

        router
            .on(GroupMessage, async(channel, message) => {
                const reply = wireutil.reply(options.serial)
                try {
                    if (!await plugin.checkBeforeAction('GroupMessage', message, channel, reply)) {
                        return
                    }

                    await plugin.join(message.owner!, message.timeout!, message.usage!, message.keys, message.publicKeys)
                    push.send([
                        channel,
                        reply.okay()
                    ])
                }
                catch (err: any) {
                    log.error('Failed processing GroupMessage: %s', err?.message)
                    if (err instanceof grouputil.AlreadyGroupedError) {
                        push.send([
                            channel,
                            reply.fail(err.message)
                        ])
                    }
                }
            })
            .on(DevicePresentMessage, (channel, {serial}) => {
                if (serial === options.serial) {
                    plugin.tellSession()
                }
            })
            .on(BookDeviceMessage, async(channel, message) => {
                const reply = wireutil.reply(options.serial)
                try {
                    const group = await plugin.book(message.owner!, message.duration!, message.keys, message.publicKeys)
                    push.send([
                        channel,
                        reply.okay(group ? 'in use' : 'free')
                    ])
                }
                catch (err: any) {
                    log.error('Failed processing BookDeviceMessage: %s', err?.message)
                    push.send([
                        channel,
                        reply.fail(err?.message)
                    ])
                }
            })
            .on(AutoGroupMessage, async(channel, message) => {
                try {
                    await plugin.join(message.owner!, 0, message.identifier, [])
                    plugin.emit('autojoin', message.identifier, true)
                }
                catch (err: any) {
                    log.error('Failed processing AutoGroupMessage: %s', err?.message)
                    if (err instanceof grouputil.AlreadyGroupedError) {
                        plugin.emit('autojoin', message.identifier, false)
                    }
                }
            })
            .on(UngroupMessage, async(channel, message) => {
                const reply = wireutil.reply(options.serial)
                try {
                    if (!await plugin.checkBeforeAction('UngroupMessage', message, channel, reply)) {
                        return
                    }

                    await plugin.leave('ungroup_request')
                    push.send([
                        channel,
                        reply.okay()
                    ])
                }
                catch (err: any) {
                    if (err instanceof grouputil.NoGroupError) {
                        // Device is already not in any group - desired state achieved, respond okay
                        log.info('Device was not in any group during UngroupMessage, treating as success')
                        push.send([
                            channel,
                            reply.okay()
                        ])
                        return
                    }
                    log.error('Failed processing UngroupMessage: %s', err?.message)
                }
            })

        // A queued timeout or shutdown can arrive after a manual release.
        const leaveIfOwned = async(reason: string, channel?: string) => {
            try {
                if (channel && !plugin.ownsChannel(channel)) {
                    return
                }
                await plugin.leave(reason)
            }
            catch (err: any) {
                if (!(err instanceof grouputil.NoGroupError)) {
                    log.error('Failed to leave group (%s): %s', reason, err?.message)
                }
            }
        }
        channels.on('timeout', (channel: string) => leaveIfOwned('automatic_timeout', channel))
        lifecycle.observe(() => leaveIfOwned('device_absent'))

        return plugin
    })
