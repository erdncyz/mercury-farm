import events from 'events'
import Promise from 'bluebird'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wire from '../../../wire/index.js'
import wireutil from '../../../wire/util.js'
import * as grouputil from '../../../util/grouputil.js'
import lifecycle from '../../../util/lifecycle.js'
import db from '../../../db/index.js'
import dbapi from '../../../db/api.js'
import * as apiutil from '../../../util/apiutil.js'
import solo from './solo.js'
import router from '../../base-device/support/router.js'
import push from '../../base-device/support/push.js'
import sub from '../../base-device/support/sub.js'
import channels from '../../base-device/support/channels.js'
import {
    AutoGroupMessage, BookDeviceMessage, DeviceBookedMessage, DevicePresentMessage, GroupMessage, UngroupMessage
} from '../../../wire/wire.js'

export default syrup.serial()
    .dependency(solo)
    .dependency(router)
    .dependency(push)
    .dependency(sub)
    .dependency(channels)
    .define(async(options, solo, router, push, sub, channels) => {
        const log = logger.createLogger('device:plugins:group')
        let currentGroup = null
        let currentUsage = null
        let onlyBooked = false // The session began with a booking, and nobody opened the device since.

        await db.connect()

        /** @type {any} */
        let plugin = new events.EventEmitter()

        plugin.get = Promise.method(() => {
            if (!currentGroup) {
                throw new grouputil.NoGroupError()
            }
            return currentGroup
        })

        plugin.isAutomation = () => currentUsage === 'automation'

        const tellUser = () => {
            push.send([
                wireutil.global,
                wireutil.envelope(new wire.JoinGroupMessage(options.serial, currentGroup, currentUsage || undefined))
            ])
        }

        const tellBooking = duration => {
            push.send([wireutil.global, wireutil.pack(DeviceBookedMessage, {serial: options.serial, duration})])
        }

        plugin.join = (newGroup, timeout, usage) => {
            return plugin.get()
                .then(() => {
                    if (currentGroup.group !== newGroup.group) {
                        throw new grouputil.AlreadyGroupedError()
                    }

                    onlyBooked = false

                    if (usage) {
                        currentUsage = usage
                    }

                    log.info('Update timeout for %s', apiutil.QUARTER_MINUTES)
                    channels.updateTimeout(currentGroup.group, apiutil.QUARTER_MINUTES)

                    return currentGroup
                })
                .catch(grouputil.NoGroupError, () => {
                    currentGroup = newGroup
                    currentUsage = usage || null

                    log.important('Now owned by "%s"', currentGroup.email)
                    log.important('Device now in group "%s"', currentGroup.name)
                    log.info('Rent time is ' + timeout)
                    log.info('Subscribing to group channel "%s"', currentGroup.group)

                    channels.register(currentGroup.group, {
                        timeout: timeout || options.groupTimeout,
                        alias: solo.channel
                    })

                    dbapi.enhanceStatusChangedAt(options.serial, timeout, 'session')
                        .catch(err => log.warn('Could not store how long the session may last: %s', err))

                    sub.subscribe(currentGroup.group)

                    tellUser()
                    plugin.emit('join', currentGroup)

                    return currentGroup
                })
        }

        // Like the other devices: without a booking the device goes back to the others when idle.
        plugin.book = async(owner, duration) => {
            if (!currentGroup && duration) {
                await plugin.join(owner)
                onlyBooked = true
            }

            if (!currentGroup) {
                return null
            }

            if (currentGroup.email !== owner.email) {
                throw new grouputil.AlreadyGroupedError()
            }

            if (!duration && onlyBooked) {
                await plugin.leave('ungroup_request')
                return null
            }

            channels.hold(currentGroup.group, duration)
            tellBooking(duration)

            return currentGroup
        }

        plugin.keepalive = () => {
            if (currentGroup) {
                channels.keepalive(currentGroup.group)
            }
        }

        plugin.leave = (reason) => {
            return plugin.get()
                .then(group => {
                    log.important('No longer owned by "%s"', group.email)
                    log.info('Unsubscribing from group channel "%s"', group.group)

                    channels.unregister(group.group)
                    sub.unsubscribe(group.group)

                    push.send([
                        wireutil.global,
                        wireutil.envelope(new wire.LeaveGroupMessage(
                            options.serial
                            , group
                            , reason
                        ))
                    ])

                    currentGroup = null
                    currentUsage = null
                    onlyBooked = false
                    plugin.emit('leave', group)

                    return group
                })
        }

        router
            .on(GroupMessage, (channel, message) => {
                let reply = wireutil.reply(options.serial)
                Promise.method(() => {
                    return plugin.join(message.owner, message.timeout, message.usage)
                })()
                    .then(() =>{
                        push.send([
                            channel,
                            reply.okay()
                        ])
                    })
                    .catch(grouputil.RequirementMismatchError, (err) => {
                        push.send([
                            channel,
                            reply.fail(err.message)
                        ])
                    })
                    .catch(grouputil.AlreadyGroupedError, (err) => {
                        push.send([
                            channel,
                            reply.fail(err.message)
                        ])
                    })
            })
            // The farm ends the session of a device that it has not heard of for a while. Here it has gone on.
            .on(DevicePresentMessage, (channel, {serial}) => {
                if (serial !== options.serial || !currentGroup) {
                    return
                }
                const booked = channels.getHold(currentGroup.group)
                tellUser()
                if (booked) {
                    tellBooking(booked)
                }
            })
            .on(BookDeviceMessage, async(channel, message) => {
                const reply = wireutil.reply(options.serial)
                try {
                    const group = await plugin.book(message.owner, message.duration)
                    push.send([channel, reply.okay(group ? 'in use' : 'free')])
                }
                catch (/** @type {any} */ err) {
                    push.send([channel, reply.fail(err?.message)])
                }
            })
            .on(AutoGroupMessage, (channel, message) => {
                return plugin.join(message.owner, message.timeout, message.identifier)
                    .then(() => {
                        plugin.emit('autojoin', message.identifier, true)
                    })
                    .catch(grouputil.AlreadyGroupedError, () => {
                        plugin.emit('autojoin', message.identifier, false)
                    })
            })
            .on(UngroupMessage, (channel, message) => {
                let reply = wireutil.reply(options.serial)
                Promise.method(() => {
                    return plugin.leave('ungroup_request')
                })()
                    .then(() => {
                        push.send([
                            channel,
                            reply.okay()
                        ])
                    })
                    .catch(grouputil.NoGroupError, err => {
                        push.send([
                            channel,
                            reply.fail(err.message)
                        ])
                    })
            })

        // @ts-ignore
        channels.on('timeout', channel => {
            if (currentGroup && channel === currentGroup.group) {
                plugin.leave('automatic_timeout')
            }
        })

        lifecycle.observe(() => {
            return plugin.leave('device_absent')
                .catch(grouputil.NoGroupError, () => true)
        })

        return plugin
    })
