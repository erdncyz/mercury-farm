import {startLogs} from '../log/mercury.js'
/**
* Copyright 2019 contains code contributed by Orange SA, authors: Denis Barbaron - Licensed under the Apache license 2.0
**/

import http from 'http'
import util from 'util'
import {setTimeout as sleep} from 'node:timers/promises'
import Promise from 'bluebird'
import _ from 'lodash'
import postmanRequest from 'postman-request'
import {v4 as uuidv4} from 'uuid'
import logger from '../../util/logger.js'
import wire from '../../wire/index.js'
import wireutil from '../../wire/util.js'
import {WireRouter} from '../../wire/router.js'
import datautil from '../../util/datautil.js'
import {bookingFields} from '../../util/booking.js'
import {describeAdbKeys, readAdbKey} from '../../util/adb-key.js'
import lifecycle from '../../util/lifecycle.js'
import cookieSession from './middleware/cookie-session.js'
import ip from './middleware/remote-ip.js'
import auth from './middleware/auth.js'
import targetHost from './util/target-host.js'
import * as jwtutil from '../../util/jwtutil.js'
import * as apiutil from '../../util/apiutil.js'
import {Server} from 'socket.io'
import db from '../../db/index.js'
import EventEmitter from 'events'
import generateToken from '../api/helpers/generateToken.js'
import {UpdateAccessTokenMessage, DeleteUserMessage, DeviceChangeMessage, UserChangeMessage, GroupChangeMessage, DeviceGroupChangeMessage, GroupUserChangeMessage, DeviceIntroductionMessage, InitializeIosDeviceState, DeviceReadyMessage, DevicePresentMessage, DeviceAbsentMessage, InstalledApplications, JoinGroupMessage, JoinGroupByAdbFingerprintMessage, LeaveGroupMessage, DeviceBookedMessage, DeviceStatusMessage, DeviceIdentityMessage, TransactionProgressMessage, TransactionDoneMessage, TransactionTreeMessage, DeviceLogcatEntryMessage, AirplaneModeEvent, UpdateIosDevice, BatteryEvent, GetServicesAvailabilityMessage, DeviceBrowserMessage, ConnectivityEvent, PhoneStateEvent, RotationEvent, SizeIosDevice, CapabilitiesMessage, ReverseForwardsEvent, TemporarilyUnavailableMessage, UpdateRemoteConnectUrl, ShellCommandMessage, DevicePoseMessage} from '../../wire/wire.js'
import AllModel from '../../db/models/all/index.js'
import DeviceModel from '../../db/models/device/index.js'
import UserModel from '../../db/models/user/index.js'
const request = Promise.promisifyAll(postmanRequest)
const IOS_SCREEN_CAPTURE_MODES = ['native', 'mjpeg', 'auto', 'avcapture']

/** @param {import('../../wire/wire.js').UpdateIosDevice | undefined} device */
const describeIosDevice = (device) => ({
    manufacturer: 'Apple',
    model: device?.name,
    marketName: device?.name,
    product: device?.name,
    platform: device?.platform,
    version: device?.sdk,
    sdk: device?.sdk,
    abi: device?.architecture
})

export default (async function(options) {
    const log = logger.createLogger('websocket')
    const server = http.createServer()

    const io = new Server(server, {
        serveClient: false,
        transports: ['websocket'],
        pingTimeout: 60000,
        pingInterval: 30000
    })

    const channelRouter = new EventEmitter()
    const {
        sub
        , subdev
        , push
        , pushdev
    } = await db.createZMQSockets({...options.endpoints}, log)
    await db.connect({push, pushdev, channelRouter})
    startLogs(db.collection('mercuryLogs'), logger, 'websocket')

    ;[wireutil.global].forEach(function(channel) {
        log.info('Subscribing to permanent webosocket channel "%s"', channel)
        sub.subscribe(channel)
    })
    sub.on('message', function(channel, data) {
        channelRouter.emit(channel.toString(), channel, data)
    })

    io.use(cookieSession({
        name: options.ssid,
        keys: [options.secret]
    }))
    io.use(ip({
        trust: function() {
            return true
        }
    }))
    io.use(auth({secret: options.secret}))
    io.on('connection', function(socket) {
        const req = socket.request

        // @ts-ignore
        const {user} = req
        const channels = []

        // The devices this page may control.
        user.ownedChannels = new Set()

        // A page that stays open while this server starts again does not ask for its device anew. It would
        // go on showing the device, and every key pressed there would be lost.
        const findOwnedChannels = async() => {
            try {
                const devices = await DeviceModel.loadUserDevices(user.email)
                devices.forEach(({channel}) => user.ownedChannels.add(channel))
            }
            catch (/** @type {any} */ err) {
                log.error('Could not load the devices of %s: %s', user.email, err?.message)
            }
        }
        findOwnedChannels()

        // @ts-ignore
        user.ip = socket.handshake.query.uip || req.ip
        socket.emit('socket.ip', user.ip)
        function joinChannel(channel) {
            channels.push(channel)
            log.info('Subscribing to permanent websocket joinChannel channel "%s"', channel)
            channelRouter.on(channel, messageListener)
            sub.subscribe(channel)
        }
        function leaveChannel(channel) {
            _.pull(channels, channel)
            channelRouter.removeListener(channel, messageListener)
            sub.unsubscribe(channel)
        }

        const deviceIsOwned = (channel) => user?.ownedChannels?.has(channel)

        // The devices that this page has just asked for, by the channel of their answer.
        const askedDevices = new Map()

        // "Repair touch": the device reports itself again, and an iPhone gets a new touch connection.
        // The page waits for the answer, since a phone takes some seconds until touches arrive.
        const repairTouch = (channel, responseChannel) => {
            if (deviceIsOwned(channel)) {
                joinChannel(responseChannel)
                push.send([channel, wireutil.transaction(responseChannel, new wire.ProbeMessage())])
            }
        }

        // This socket hears of a device only when its user joins it. A page that was opened later asks
        // the database, for instance to release a device from the list.
        const isUsersDevice = async(channel, serial) => {
            if (deviceIsOwned(channel)) {
                return true
            }
            const device = serial ? await AllModel.getInstalledApplications({serial}) : null
            return Boolean(device && device.channel === channel && device.owner?.email === user.email)
        }

        const refuse = (responseChannel, reason) => {
            socket.emit('tx.done', responseChannel, {success: false, data: reason})
        }

        // The legacy wire constructor takes fields by position, so the UI payload
        // ({filters: {tag, priority}} or {filters: [...]}) must become the filters array.
        const logcatFilters = (data) => {
            const filters = data?.filters
            let list = []
            if (Array.isArray(filters)) {
                list = filters
            }
            else if (filters) {
                list = [filters]
            }
            return list.map(filter => ({
                tag: String(filter?.tag || '*'),
                priority: Math.max(0, Number(filter?.priority) || 0)
            }))
        }

        function trySendPush(args) {
            if (deviceIsOwned(args[0])) {
                return push.send(args)
            }
        }

        function createKeyHandler(Klass) {
            return function(channel, data) {
                if (user?.ownedChannels?.has(channel)) {
                    push.send([channel, wireutil.envelope(new Klass(data.key))])
                }
            }
        }

        function toNumber(value, fallback) {
            const parsed = Number(value)
            return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
        }

        function toBool(value, fallback) {
            if (typeof value === 'boolean') {
                return value
            }
            if (value === undefined || value === null || value === '') {
                return fallback
            }
            const normalized = String(value).trim().toLowerCase()
            if (['1', 'true', 'yes', 'on'].includes(normalized)) {
                return true
            }
            if (['0', 'false', 'no', 'off'].includes(normalized)) {
                return false
            }
            return fallback
        }

        function buildIosRuntimeSettingsPayload(runtimeSettings) {
            if (!runtimeSettings || typeof runtimeSettings !== 'object') {
                return null
            }

            return {
                touchWatchdogTimeoutMs: toNumber(runtimeSettings.touchWatchdogTimeoutMs, 10000),
                wdaRequestTimeoutMs: toNumber(runtimeSettings.wdaRequestTimeoutMs, 15000),
                wdaSessionTimeoutMs: toNumber(runtimeSettings.wdaSessionTimeoutMs, 30000),
                actionTimeoutRecoveryThreshold: toNumber(runtimeSettings.actionTimeoutRecoveryThreshold, 3),
                touchRecoveryCooldownMs: toNumber(runtimeSettings.touchRecoveryCooldownMs, 5000),
                wdaLeanMode: toBool(runtimeSettings.wdaLeanMode, true),
                wdaMjpegQuality: toNumber(runtimeSettings.wdaMjpegQuality, 40),
                wdaMjpegScaling: toNumber(runtimeSettings.wdaMjpegScaling, 50),
                wdaTreeCacheMs: toNumber(runtimeSettings.wdaTreeCacheMs, 500),
                typeKeyDelayMs: toNumber(runtimeSettings.typeKeyDelayMs, 80),
                // '' tells the device to use the provider's IOS_SCREEN_CAPTURE_MODE.
                screenCaptureMode: IOS_SCREEN_CAPTURE_MODES.includes(runtimeSettings.screenCaptureMode) ?
                    runtimeSettings.screenCaptureMode :
                    ''
            }
        }

        function buildAndroidRuntimeSettingsPayload(runtimeSettings) {
            if (!runtimeSettings || typeof runtimeSettings !== 'object') {
                return null
            }

            return {
                screenFrameRate: toNumber(runtimeSettings.screenFrameRate, 20),
                screenJpegQuality: toNumber(runtimeSettings.screenJpegQuality, 10)
            }
        }

        function pushIosRuntimeSettings(channel, runtimeSettings) {
            const payload = buildIosRuntimeSettingsPayload(runtimeSettings)
            if (!payload) {
                return
            }

            push.send([
                channel,
                wireutil.envelope(new wire.ApplyIosRuntimeSettingsMessage(
                    payload.touchWatchdogTimeoutMs,
                    payload.wdaRequestTimeoutMs,
                    payload.wdaSessionTimeoutMs,
                    payload.actionTimeoutRecoveryThreshold,
                    payload.touchRecoveryCooldownMs,
                    payload.wdaLeanMode,
                    payload.wdaMjpegQuality,
                    payload.wdaMjpegScaling,
                    payload.wdaTreeCacheMs,
                    payload.typeKeyDelayMs,
                    payload.screenCaptureMode
                ))
            ])
        }

        function pushAndroidRuntimeSettings(channel, runtimeSettings) {
            const payload = buildAndroidRuntimeSettingsPayload(runtimeSettings)
            if (!payload) {
                return
            }

            push.send([
                channel,
                wireutil.envelope(new wire.ApplyAndroidRuntimeSettingsMessage(
                    payload.screenFrameRate,
                    payload.screenJpegQuality
                ))
            ])
        }

        function pushRuntimeSettings(channel, runtimeSettings) {
            pushAndroidRuntimeSettings(channel, runtimeSettings?.androidRuntimeSettings)
            pushIosRuntimeSettings(channel, runtimeSettings?.iosRuntimeSettings)
        }

        // Runtime settings are global (chosen by an admin), not per user.
        function sendGlobalRuntimeSettingsToChannel(channel) {
            return UserModel.loadGlobalRuntimeSettings()
                .then((runtimeSettings) => {
                    if (deviceIsOwned(channel)) {
                        pushRuntimeSettings(channel, runtimeSettings)
                    }
                })
                .catch((err) => {
                    log.error('Failed to apply runtime settings to channel %s: %s', channel, err?.message || err)
                })
        }
        let disconnectSocket
        // Every page has a listener of its own, so it passes a message on to that page only.
        var messageListener = new WireRouter()
            .on(UpdateAccessTokenMessage, function() {
                socket.emit('user.keys.accessToken.updated')
            })
            .on(DeleteUserMessage, function() {
                disconnectSocket(true)
            })
            .on(DeviceChangeMessage, function(channel, message) {
                if (user.groups.subscribed.indexOf(message.device.group.id) > -1) {
                    socket.emit('device.change', {
                        important: true,
                        data: {
                            serial: message.device.serial,
                            group: message.device.group
                        }
                    })
                }
                if (user.groups.subscribed.indexOf(message.device.group.origin) > -1 ||
                user.groups.subscribed.indexOf(message.oldOriginGroupId) > -1) {
                    socket.emit('user.settings.devices.' + message.action, message)
                }
            })
            .on(UserChangeMessage, function(channel, message) {
                if (message.user.email === user.email) {
                    user.privilege = message.user.privilege
                }
                Promise.map(message.targets, function(target) {
                    socket.emit('user.' + target + '.users.' + message.action, message)
                })
            })
            .on(GroupChangeMessage, function(channel, message) {
                if (user.privilege === 'admin' ||
                user.email === message.group.owner.email ||
                !apiutil.isOriginGroup(message.group.class) &&
                            (message.isChangedDates || message.isChangedClass || message.devices.length)) {
                    socket.emit('user.settings.groups.' + message.action, message)
                }
                if (message.subscribers.indexOf(user.email) > -1) {
                    socket.emit('user.view.groups.' + message.action, message)
                }
            })
            .on(DeviceGroupChangeMessage, function(channel, message) {
                if (user.groups.subscribed.indexOf(message.id) > -1) {
                    if (user.groups.subscribed.indexOf(message.group.id) > -1) {
                        socket.emit('device.updateGroupDevice', {
                            important: true,
                            data: {
                                serial: message.serial,
                                group: message.group
                            }
                        })
                    }
                    else {
                        socket.emit('device.removeGroupDevices', {important: true, devices: [message.serial]})
                    }
                }
                else if (user.groups.subscribed.indexOf(message.group.id) > -1) {
                    socket.emit('device.addGroupDevices', {important: true, devices: [message.serial]})
                }
            })
            .on(GroupUserChangeMessage, function(channel, message) {
                if (message.users.indexOf(user.email) > -1) {
                    if (message.isAdded) {
                        user.groups.subscribed = _.union(user.groups.subscribed, [message.id])
                        if (message.devices.length) {
                            socket.emit('device.addGroupDevices', {important: true, devices: message.devices})
                        }
                    }
                    else {
                        if (message.devices.length) {
                            socket.emit('device.removeGroupDevices', {important: true, devices: message.devices})
                        }
                        if (message.isDeletedLater) {
                            setTimeout(function() {
                                user.groups.subscribed = _.without(user.groups.subscribed, message.id)
                            }, 5000)
                        }
                        else {
                            user.groups.subscribed = _.without(user.groups.subscribed, message.id)
                        }
                    }
                }
            })
            .on(DeviceIntroductionMessage, function(channel, message) {
                if (message && message.group && user.groups.subscribed.indexOf(message.group.id) > -1) {
                    socket.emit('device.add', {
                        important: true,
                        data: {
                            serial: message.serial,
                            present: true,
                            provider: message.provider,
                            owner: null,
                            status: message.status,
                            ready: false,
                            reverseForwards: [],
                            group: message.group
                        }
                    })
                }
            })
            // What an Android device says of itself in a DeviceIdentityMessage.
            .on(InitializeIosDeviceState, function(channel, message) {
                socket.emit('device.change', {
                    important: true,
                    data: {
                        serial: message.serial,
                        status: message.status,
                        ...describeIosDevice(message.options)
                    }
                })
            })
            .on(UpdateIosDevice, function(channel, message) {
                socket.emit('device.change', {
                    important: true,
                    data: {
                        serial: message.id,
                        ...describeIosDevice(message)
                    }
                })
            })
            .on(DeviceReadyMessage, function(channel, message) {
                socket.emit('device.change', {
                    important: true,
                    data: {
                        serial: message.serial,
                        channel: message.channel,
                        owner: null, // @todo Get rid of need to reset this here.
                        usage: null,
                        present: true, // After a restart nothing else says so.
                        ready: true,
                        reverseForwards: [] // @todo Get rid of need to reset this here.
                    }
                })
            })
            .on(DevicePresentMessage, function(channel, message) {
                socket.emit('device.change', {
                    important: true,
                    data: {
                        serial: message.serial,
                        present: true
                    }
                })
            })
            .on(DeviceAbsentMessage, function(channel, message) {
                socket.emit('device.change', {
                    important: true,
                    data: {
                        serial: message.serial,
                        present: false,
                        owner: null,
                        usage: null,
                        using: false,
                        likelyLeaveReason: 'device_absent'
                    }
                })

                socket.emit('device.remove', {
                    important: true,
                    data: {
                        serial: message.serial,
                        present: false,
                        likelyLeaveReason: 'device_absent'
                    }
                })
            })
            .on(InstalledApplications, function(channel, message, data) {
                socket.emit('device.applications', {
                    important: true,
                    data: {
                        serial: message.serial,
                        applications: message.applications
                    }
                })
            })
            // @TODO refactore JoimGroupMessage route
            .on(JoinGroupMessage, function(channel, message) {
                const addOwnership = (deviceChannel) => {
                    if (!deviceChannel) {
                        log.warn('JoinGroupMessage: no device channel for serial %s, remote control will not work', message.serial)
                        return
                    }

                    if (message?.owner?.email === user?.email) {
                        user.ownedChannels.add(deviceChannel)
                        sendGlobalRuntimeSettingsToChannel(deviceChannel)
                    }
                    else if (user.ownedChannels.has(deviceChannel)) {
                        user.ownedChannels.delete(deviceChannel)
                    }
                }

                AllModel.getInstalledApplications({serial: message.serial})
                    .then(applications => {
                        addOwnership(applications?.channel)

                        socket.emit(`device.application-${message.serial}`, {
                            applications: applications
                        })
                        socket.emit('device.change', {
                            important: true,
                            data: datautil.applyOwner({
                                serial: message.serial,
                                owner: message.owner,
                                likelyLeaveReason: 'owner_change',
                                usage: message.usage || null,
                                applications: applications
                            }, user)
                        })
                    })
                    .catch(err => {
                        log.error('JoinGroupMessage: failed to load device for serial %s: %s — retrying...', message.serial, err?.message || err)

                        // Retry once after a short delay to handle transient DB issues
                        setTimeout(() => {
                            AllModel.getInstalledApplications({serial: message.serial})
                                .then(applications => {
                                    addOwnership(applications?.channel)
                                    log.info('JoinGroupMessage: retry succeeded for serial %s, channel: %s', message.serial, applications?.channel)
                                })
                                .catch(retryErr => {
                                    log.error('JoinGroupMessage: retry also failed for serial %s: %s — remote control will not work', message.serial, retryErr?.message || retryErr)
                                })
                        }, 1000)

                        socket.emit('device.change', {
                            important: true,
                            data: datautil.applyOwner({
                                serial: message.serial,
                                owner: message.owner,
                                likelyLeaveReason: 'owner_change',
                                usage: message.usage || null
                            }, user)
                        })
                    })
            })
            .on(JoinGroupByAdbFingerprintMessage, function(channel, message) {
                socket.emit('user.keys.adb.confirm', {
                    title: message.comment,
                    fingerprint: message.fingerprint
                })
            })
            .on(LeaveGroupMessage, function(channel, message) {
                socket.emit('device.change', {
                    important: true,
                    data: datautil.applyOwner({
                        serial: message.serial,
                        owner: null,
                        usage: null, // Otherwise a page takes the next user for another automation.
                        likelyLeaveReason: message.reason,
                        ...bookingFields(0) // The booking ends with the session.
                    }, user)
                })
            })
            .on(DeviceBookedMessage, function(channel, message) {
                socket.emit('device.change', {
                    important: true,
                    data: {
                        serial: message.serial,
                        ...bookingFields(message.duration)
                    }
                })
            })
            .on(DeviceStatusMessage, function(channel, message) {
                socket.emit('device.change', {
                    important: true,
                    data: {
                        serial: message.serial,
                        status: message.status,
                        statusReason: message.reason ?? null,
                        likelyLeaveReason: 'status_change'
                    }
                })
            })
            .on(DeviceIdentityMessage, function(channel, message) {
                datautil.applyData(message)
                socket.emit('device.change', {
                    important: true,
                    data: message
                })
            })
            .on(TransactionProgressMessage, function(channel, message) {
                socket.emit('tx.progress', channel.toString(), message)
            })
            .on(TransactionDoneMessage, function(channel, message) {
                const answered = channel.toString()
                const taken = askedDevices.get(answered)
                askedDevices.delete(answered)
                // The device says yes some time before the farm has noted its new user. What the page sends
                // as soon as it hears that would be lost.
                if (taken && message.success) {
                    user.ownedChannels.add(taken)
                }
                socket.emit('tx.done', answered, message)
            })
            .on(TransactionTreeMessage, function(channel, message) {
                socket.emit('tx.tree', channel.toString(), message)
            })
            .on(DeviceLogcatEntryMessage, function(channel, message) {
                socket.emit('logcat.entry', message)
            })
            .on(AirplaneModeEvent, function(channel, message) {
                socket.emit('device.change', {
                    important: true,
                    data: {
                        serial: message.serial,
                        airplaneMode: message.enabled
                    }
                })
            })
            .on(BatteryEvent, function(channel, message) {
                var {serial} = message
                delete message.serial
                socket.emit('device.change', {
                    important: false,
                    data: {
                        serial: serial,
                        battery: message
                    }
                })
            })
            .on(GetServicesAvailabilityMessage, function(channel, message) {
                let serial = message.serial
                delete message.serial
                socket.emit('device.change', {
                    important: true,
                    data: {
                        serial: serial,
                        service: message
                    }
                })
            })
            .on(DeviceBrowserMessage, function(channel, message) {
                var {serial} = message
                delete message.serial
                socket.emit('device.change', {
                    important: true,
                    data: datautil.applyBrowsers({
                        serial: serial,
                        browser: message
                    })
                })
            })
            .on(ConnectivityEvent, function(channel, message) {
                var {serial} = message
                delete message.serial
                socket.emit('device.change', {
                    important: false,
                    data: {
                        serial: serial,
                        network: message
                    }
                })
            })
            .on(PhoneStateEvent, function(channel, message) {
                var {serial} = message
                delete message.serial
                socket.emit('device.change', {
                    important: false,
                    data: {
                        serial: serial,
                        network: message
                    }
                })
            })
            .on(RotationEvent, function(channel, message) {
                socket.emit('device.change', {
                    important: false,
                    data: {
                        serial: message.serial,
                        display: {
                            rotation: message.rotation
                        }
                    }
                })
            })

            // An iPhone Duo shows another screen once it is opened or closed.
            .on(SizeIosDevice, function(channel, {id, width, height, scale}) {
                socket.emit('device.change', {
                    important: false,
                    data: {
                        serial: id,
                        display: {width, height, scale}
                    }
                })
            })
            .on(CapabilitiesMessage, function(channel, message) {
                socket.emit('device.change', {
                    important: false,
                    data: {
                        serial: message.serial,
                        capabilities: {
                            hasTouch: message.hasTouch,
                            hasCursor: message.hasCursor,
                            tv: Boolean(message.tv)
                        }
                    }
                })
            })
            .on(ReverseForwardsEvent, function(channel, message) {
                socket.emit('device.change', {
                    important: false,
                    data: {
                        serial: message.serial,
                        reverseForwards: message.forwards
                    }
                })
            })
            .on(TemporarilyUnavailableMessage, function(channel, message) {
                socket.emit('temporarily-unavailable', {
                    data: {
                        removeConnectUrl: message.removeConnectUrl
                    }
                })
            })
            .on(UpdateRemoteConnectUrl, function(channel, message) {
                socket.emit('device.change', {
                    important: true,
                    data: {
                        serial: message.serial
                    }
                })
            })
            .handler()
        channelRouter.on(wireutil.global, messageListener)
        // User's private group
        joinChannel(user.group)
        new Promise(function(resolve) {
            disconnectSocket = resolve
            socket.on('disconnect', resolve)
                // Global messages for all clients using socket.io
                //
                // Device note
                .on('device.note', function(data) {
                    return AllModel
                        .loadDevice(user.groups.subscribed, data?.serial)
                        .then(async function(device) {
                            if (!device) {
                                return null
                            }
                            await AllModel.setDeviceNote(device.serial, data.note)
                            return AllModel.loadDevice(user.groups.subscribed, device.serial)
                        })
                        .then(function(device) {
                            if (device) {
                                io.emit('device.change', {
                                    important: true,
                                    data: {
                                        serial: device.serial,
                                        notes: device.notes
                                    }
                                })
                            }
                        })
                })
                .on('device.displayName', function(data) {
                    if (!data || typeof data.serial !== 'string' || typeof data.displayName !== 'string') {
                        return
                    }

                    const displayName = data.displayName.trim().slice(0, 100)
                    return AllModel
                        .loadDevice(user.groups.subscribed, data.serial)
                        .then(function(device) {
                            if (!device) {
                                return null
                            }
                            return AllModel
                                .setDeviceDisplayName(data.serial, displayName)
                                .then(function() {
                                    return AllModel.loadDevice(user.groups.subscribed, data.serial)
                                })
                        })
                        .then(function(device) {
                            if (device) {
                                io.emit('device.change', {
                                    important: true,
                                    data: {
                                        serial: device.serial,
                                        displayName: device.displayName || ''
                                    }
                                })
                            }
                        })
                })
                // Client specific messages
                //
                // Settings
                .on('user.settings.update', async function(data) {
                    if (!data || typeof data !== 'object') {
                        return
                    }

                    // The announcement and the runtime settings are for everybody.
                    const runtimeChanges = _.pick(data, UserModel.GLOBAL_RUNTIME_SETTINGS_KEYS)
                    const globalChanges = {..._.pick(data, 'alertMessage'), ...runtimeChanges}
                    const personalChanges = _.omit(data, Object.keys(globalChanges))

                    try {
                        if (!_.isEmpty(personalChanges)) {
                            user.settings = {
                                ...(user.settings || {}),
                                ...personalChanges
                            }
                            await UserModel.updateUserSettings(user.email, personalChanges)
                        }

                        if (_.isEmpty(globalChanges)) {
                            return
                        }
                        if (user.privilege !== apiutil.ADMIN) {
                            log.warn('Ignoring a change of the settings for everybody from non-admin user %s', user.email)
                            return
                        }

                        await UserModel.updateUserSettings(apiutil.MERCURY_ADMIN_EMAIL, globalChanges)
                        if (_.isEmpty(runtimeChanges)) {
                            return
                        }
                        io.emit('user.settings.runtime.updated', runtimeChanges)

                        const channels = await AllModel.loadOwnedDeviceChannels()
                        channels.forEach((channel) => pushRuntimeSettings(channel, runtimeChanges))
                    }
                    catch (err) {
                        log.error('Failed to save settings: %s', err?.message || err)
                    }
                })
                .on('user.settings.reset', function() {
                    UserModel.resetUserSettings(user.email)
                })
                .on('user.keys.accessToken.generate', async(data) => {
                    const {title} = data
                    const token = generateToken(user, options.secret)
                    await AllModel
                        .saveUserAccessToken(user.email, {
                            title: title,
                            id: token.id,
                            jwt: token.jwt
                        })
                    socket.emit('user.keys.accessToken.generated', {
                        title: title,
                        token: token.jwt
                    })
                })
                .on('user.keys.accessToken.remove', function(data) {
                    const isAdmin = user.privilege === apiutil.ADMIN
                    const email = (isAdmin ? data.email : null) || user.email
                    return AllModel
                        .removeUserAccessToken(email, data.title)
                        .then(function() {
                            socket.emit('user.keys.accessToken.updated')
                        })
                })
                .on('user.keys.adb.add', async function(data) {
                    try {
                        const {fingerprint, publicKey} = await readAdbKey(data.key)
                        const key = {title: data.title, fingerprint}
                        if (!await UserModel.insertUserAdbKey(user.email, {...key, publicKey})) {
                            socket.emit('user.keys.adb.error', {message: 'ADB key already registered'})
                            return
                        }
                        socket.emit('user.keys.adb.added', key)
                        push.send([wireutil.global, wireutil.envelope(new wire.AdbKeysUpdatedMessage())])
                    }
                    catch (err) {
                        socket.emit('user.keys.adb.error', {message: err instanceof Error ? err.message : 'Failed to add ADB key'})
                    }
                })
                .on('user.keys.adb.accept', async function(data) {
                    try {
                        const key = {title: data.title, fingerprint: data.fingerprint}
                        if (!await UserModel.insertUserAdbKey(user.email, key)) {
                            return
                        }
                        socket.emit('user.keys.adb.added', key)
                        push.send([user.group, wireutil.envelope(new wire.AdbKeysUpdatedMessage())])
                    }
                    catch (err) {
                        socket.emit('user.keys.adb.error', {message: err instanceof Error ? err.message : 'Failed to add ADB key'})
                    }
                })
                .on('user.keys.adb.remove', function(data) {
                    return UserModel
                        .deleteUserAdbKey(user.email, data.fingerprint)
                        .then(function() {
                            socket.emit('user.keys.adb.removed', data)
                        })
                })
                // Touch events
                .on('input.touchDown', function(channel, data) {
                    trySendPush([
                        channel,
                        wireutil.envelope(new wire.TouchDownMessage(data.seq, data.contact, data.x, data.y, data.pressure))
                    ])
                })
                .on('input.touchMove', function(channel, data) {
                    try {
                        trySendPush([
                            channel,
                            wireutil.envelope(new wire.TouchMoveMessage(data.seq, data.contact, data.x, data.y, data.pressure))
                        ])
                    }
                    catch (/** @type {any} */ err) {
                    // legacy workaround for upstream issue #1180
                        log.error('input.touchMove had an error: %s', err)
                    }
                })
                .on('input.touchMoveIos', function(channel, data) {
                    data.duration = typeof data.duration === 'number' ? data.duration : 0.018
                    trySendPush([
                        channel,
                        wireutil.envelope(new wire.TouchMoveIosMessage(data.toX, data.toY, data.fromX, data.fromY, data.duration))
                    ])
                })
                .on('tapDeviceTreeElement', function(channel, data) {
                    trySendPush([
                        channel,
                        wireutil.envelope(new wire.TapDeviceTreeElement(data.label))
                    ])
                })
                .on('input.touchUp', function(channel, data) {
                    trySendPush([
                        channel,
                        wireutil.envelope(new wire.TouchUpMessage(data.seq, data.contact))
                    ])
                })
                .on('input.touchCommit', function(channel, data) {
                    trySendPush([
                        channel,
                        wireutil.envelope(new wire.TouchCommitMessage(data.seq))
                    ])
                })
                .on('input.touchReset', function(channel, data) {
                    trySendPush([
                        channel,
                        wireutil.envelope(new wire.TouchResetMessage(data.seq))
                    ])
                })
                .on('input.gestureStart', function(channel, data) {
                    trySendPush([
                        channel,
                        wireutil.envelope(new wire.GestureStartMessage(data.seq))
                    ])
                })
                .on('input.gestureStop', function(channel, data) {
                    trySendPush([
                        channel,
                        wireutil.envelope(new wire.GestureStopMessage(data.seq))
                    ])
                })
                // Key events
                .on('input.keyDown', createKeyHandler(wire.KeyDownMessage))
                .on('input.keyUp', createKeyHandler(wire.KeyUpMessage))
                .on('input.keyPress', createKeyHandler(wire.KeyPressMessage))
                .on('input.type', function(channel, data) {
                    trySendPush([
                        channel,
                        wireutil.envelope(new wire.TypeMessage(data.text))
                    ])
                })
                .on('display.rotate', function(channel, data) {
                    trySendPush([
                        channel,
                        wireutil.envelope(new wire.RotateMessage(data.rotation))
                    ])
                })
                .on('quality.change', function(channel, data) {
                    const quality = Math.round(Number(data?.quality))
                    if (!(quality > 0 && quality <= 100)) {
                        return
                    }
                    trySendPush([
                        channel,
                        wireutil.envelope(new wire.ChangeQualityMessage(quality))
                    ])
                })
                .on('display.refresh', function(channel) {
                    // Safety net for corrupted display data (e.g. width/height
                    // wiped in DB): ask the device worker to re-report its
                    // identity. Android responds to ProbeMessage with a fresh
                    // DeviceIdentityMessage and iOS re-sends SizeIosDevice, so
                    // the stored display size gets restored and touch input
                    // starts working again.
                    trySendPush([
                        channel,
                        wireutil.envelope(new wire.ProbeMessage())
                    ])
                })
                // Transactions
                .on('display.repair', repairTouch)
                .on('display.repairIos', repairTouch)
                .on('airplane.set', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.AirplaneSetMessage(data))
                    ])
                })
                .on('clipboard.paste', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.PasteMessage(data.text))
                    ])
                })
                .on('clipboard.pasteIos', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.PasteMessage(data.text))
                    ])
                })
                .on('clipboard.copy', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.CopyMessage())
                    ])
                })
                .on('clipboard.copyIos', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.CopyMessage())
                    ])
                })
                .on('device.identify', function(channel, responseChannel) {
                    trySendPush([
                        channel,
                        wireutil.transaction(responseChannel, new wire.PhysicalIdentifyMessage())
                    ])
                })
                .on('device.reboot', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.RebootMessage())
                    ])
                })
                // Fold or unfold a foldable simulator (iPhone Duo): closed, partial or open
                .on('device.poseIos', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel) || !['closed', 'partial', 'open'].includes(data?.pose)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.tr(responseChannel, DevicePoseMessage, {pose: data.pose})
                    ])
                })
                .on('device.rebootIos', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.RebootMessage())
                    ])
                })
                .on('account.check', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.AccountCheckMessage(data))
                    ])
                })
                .on('account.remove', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.AccountRemoveMessage(data))
                    ])
                })
                .on('account.addmenu', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.AccountAddMenuMessage())
                    ])
                })
                .on('account.add', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.AccountAddMessage(data.user, data.password))
                    ])
                })
                .on('account.get', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.AccountGetMessage(data))
                    ])
                })
                .on('sd.status', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.SdStatusMessage())
                    ])
                })
                .on('ringer.set', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.RingerSetMessage(data.mode))
                    ])
                })
                .on('ringer.get', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.RingerGetMessage())
                    ])
                })
                .on('wifi.set', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.WifiSetEnabledMessage(data.enabled))
                    ])
                })
                .on('wifi.get', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.WifiGetStatusMessage())
                    ])
                })
                .on('bluetooth.set', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.BluetoothSetEnabledMessage(data.enabled))
                    ])
                })
                .on('bluetooth.get', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.BluetoothGetStatusMessage())
                    ])
                })
                .on('bluetooth.cleanBonds', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.BluetoothCleanBondedMessage())
                    ])
                })
                .on('group.invite', async(channel, responseChannel, data) => {
                    // The groups say who may use a device. The page asks only for such devices.
                    const wanted = await AllModel.loadDevice(user.groups.subscribed, data?.requirements?.serial?.value)
                    if (wanted?.channel !== channel) {
                        return refuse(responseChannel, 'Device not found')
                    }
                    const isKnown = deviceIsOwned(channel)
                    askedDevices.set(responseChannel, channel)
                    joinChannel(responseChannel)
                    const {keys, publicKeys} = describeAdbKeys(await UserModel.getUserAdbKeys(user.email))
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.GroupMessage(
                            new wire.OwnerMessage(user.email, user.name, user.group),
                            data.timeout || null,
                            wireutil.toDeviceRequirements(data.requirements),
                            null,
                            keys,
                            publicKeys
                        ))
                    ])

                    // If this user already owns the device (e.g. re-join after a page
                    // refresh or a websocket reconnect), the device worker only renews
                    // the timeout and never emits another JoinGroupMessage, so the
                    // ownership set of this socket would stay empty and every
                    // key/touch/shell message would be dropped silently. Register
                    // ownership eagerly from the current DB state to cover that case.
                    const serial = data?.requirements?.serial?.value
                    if (serial) {
                        AllModel.getInstalledApplications({serial})
                            .then((device) => {
                                if (device?.channel && device?.owner?.email === user.email && !isKnown) {
                                    user.ownedChannels.add(device.channel)
                                    sendGlobalRuntimeSettingsToChannel(device.channel)
                                }
                            })
                            .catch((err) => {
                                log.error('group.invite: ownership re-check failed for serial %s: %s', serial, err?.message || err)
                            })
                    }
                })
                .on('group.kick', async(channel, responseChannel, data) => {
                    // An admin may also end the session of somebody else.
                    if (user.privilege !== apiutil.ADMIN &&
                        !await isUsersDevice(channel, data?.requirements?.serial?.value)) {
                        return refuse(responseChannel, 'Device is not owned by you')
                    }
                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.UngroupMessage(wireutil.toDeviceRequirements(data.requirements)))
                    ])
                })
                .on('tx.cleanup', function(channel) {
                    askedDevices.delete(channel)
                    leaveChannel(channel)
                })
                .on('tx.punch', function(channel) {
                    joinChannel(channel)
                    socket.emit('tx.punch', channel)
                })
                .on('shell.command', function(channel, responseChannel, data) {
                    // The Shell page of an admin asks every Android device, whoever uses it.
                    if (!deviceIsOwned(channel) && user.privilege !== apiutil.ADMIN) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.tr(responseChannel, ShellCommandMessage, data)
                    ])
                })
                .on('shell.keepalive', function(channel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    push.send([
                        channel,
                        wireutil.envelope(new wire.ShellKeepAliveMessage(data))
                    ])
                })
                .on('device.install', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    const installFlags = ['-r']
                    const isApi = false
                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        // @ts-ignore
                        wireutil.transaction(responseChannel, new wire.InstallMessage(data.href, data.launch === true, isApi, JSON.stringify(data.manifest), installFlags, req.internalJwt))
                    ])
                })
                .on('device.installIos', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    const isApi = false
                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        // @ts-ignore
                        wireutil.transaction(responseChannel, new wire.InstallMessage(data.href, data.launch === true, isApi, JSON.stringify(data.manifest), [], req.internalJwt))
                    ])
                })
                .on('device.uninstall', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.UninstallMessage(data.packageName))
                    ])
                })
                .on('device.uninstallIos', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.UninstallMessage(data.packageName))
                    ])
                })
                .on('device.launchApp', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.LaunchDeviceApp(data.pkg))
                    ])
                })
                .on('device.getApps', async(channel, responseChannel) => {
                    // The page asks as soon as it has the device, a moment before its owner is known here.
                    for (let tries = 0; tries < 20 && !deviceIsOwned(channel); tries++) {
                        await sleep(100)
                    }
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.GetInstalledApplications())
                    ])
                })
                .on('app.kill', async(channel, responseChannel, data) => {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(
                            responseChannel,
                            data?.force ?
                                new wire.KillDeviceApp() :
                                new wire.TerminateDeviceApp()
                        )
                    ])
                })
                .on('app.getAssetList', async(channel, responseChannel) => {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.GetAppAssetsList())
                    ])
                })
                .on('app.getAsset', async(channel, responseChannel, data) => {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.GetAppAsset(data.url))
                    ])
                })
                .on('app.getAppHTML', async(channel, responseChannel) => {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.GetAppHTML())
                    ])
                })
                .on('app.getInspectServerUrl', async(channel, responseChannel) => {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.GetAppInspectServerUrl())
                    ])
                })
                .on('device.unlockDevice', function(channel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    push.send([
                        channel,
                        wireutil.envelope(new wire.UnlockDeviceMessage())
                    ])
                })
                .on('storage.upload', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    request
                        .postAsync({
                            url: util.format('%sapi/v1/resources?channel=%s', options.storageUrl, responseChannel),
                            json: true,
                            body: {
                                url: data.url
                            }
                        })
                        .catch(function(err) {
                            log.error('Storage upload had an error: %s', err)
                            leaveChannel(responseChannel)
                            socket.emit('tx.cancel', responseChannel, {
                                success: false,
                                data: 'fail_upload'
                            })
                        })
                })
                .on('forward.test', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.ForwardTestMessage({
                            ...data,
                            targetHost: targetHost(data.targetHost, user.ip)
                        }))
                    ])
                })
                .on('forward.create', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.ForwardCreateMessage({
                            ...data,
                            targetHost: targetHost(data.targetHost, user.ip)
                        }))
                    ])
                })
                .on('forward.remove', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.ForwardRemoveMessage(data))
                    ])
                })
                .on('logcat.start', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    // #455 and #459
                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.LogcatStartMessage(logcatFilters(data)))
                    ])
                })
                .on('logcat.startIos', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.LogcatStartMessage(logcatFilters(data)))
                    ])
                })
                .on('logcat.stop', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.LogcatStopMessage())
                    ])
                })
                .on('logcat.stopIos', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.LogcatStopMessage())
                    ])
                })
                .on('connect.start', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return refuse(responseChannel, 'Device is not owned by you')
                    }
                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.ConnectStartMessage())
                    ])
                })
                .on('inspector.startIos', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }
                    joinChannel(responseChannel)
                    push.send([channel, wireutil.transaction(responseChannel, new wire.ConnectStartMessage('inspector'))])
                })
                .on('inspector.stopIos', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }
                    joinChannel(responseChannel)
                    push.send([channel, wireutil.transaction(responseChannel, new wire.ConnectStopMessage('inspector'))])
                })
                .on('connect.stop', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return refuse(responseChannel, 'Device is not owned by you')
                    }
                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.ConnectStopMessage())
                    ])
                })
                .on('browser.open', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.BrowserOpenMessage(data.url, data.browser ?? undefined))
                    ])
                })
                .on('browser.openIos', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.BrowserOpenMessage(data.url, data.browser ?? undefined))
                    ])
                })
                .on('browser.clear', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.BrowserClearMessage(data.browser ?? undefined))
                    ])
                })
                .on('store.open', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.StoreOpenMessage())
                    ])
                })
                .on('store.openIos', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.StoreOpenMessage())
                    ])
                })
                .on('settings.open', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    push.send([
                        channel,
                        wireutil.envelope(new wire.DashboardOpenMessage())
                    ])
                })
                .on('screen.capture', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        // @ts-ignore
                        wireutil.transaction(responseChannel, new wire.ScreenCaptureMessage(req.internalJwt))
                    ])
                })
                .on('screen.captureIos', function(channel, responseChannel) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        // @ts-ignore
                        wireutil.transaction(responseChannel, new wire.ScreenCaptureMessage(req.internalJwt))
                    ])
                })
                .on('fs.retrieve', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        // @ts-ignore
                        wireutil.transaction(responseChannel, new wire.FileSystemGetMessage(data.file, req.internalJwt))
                    ])
                })
                .on('fs.push', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.FileSystemPushMessage(
                            data.href,
                            data.filename,
                            data.mediaType,
                            req.internalJwt
                        ))
                    ])
                })
                .on('fs.list', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.FileSystemListMessage(String(data?.dir ?? '/')))
                    ])
                })
                .on('fs.listIos', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        wireutil.transaction(responseChannel, new wire.FileSystemListMessage(String(data?.dir ?? '/')))
                    ])
                })
                .on('fs.retrieveIos', function(channel, responseChannel, data) {
                    if (!deviceIsOwned(channel)) {
                        return
                    }

                    joinChannel(responseChannel)
                    push.send([
                        channel,
                        // @ts-ignore
                        wireutil.transaction(responseChannel, new wire.FileSystemGetMessage(data.file, req.internalJwt))
                    ])
                })
                .on('policy.accept', function(data) {
                    UserModel.acceptPolicy(user.email)
                })
        })
            .finally(function() {
            // Clean up all listeners and subscriptions
                channelRouter.removeListener(wireutil.global, messageListener)
                channels.forEach(function(channel) {
                    channelRouter.removeListener(channel, messageListener)
                    sub.unsubscribe(channel)
                })
                socket.disconnect(true)
            })
            .catch(function(err) {
                log.error('Client had an error, disconnecting due to probable loss of integrity: %s', err)
            })
    })
    lifecycle.observe(function() {
        [push, pushdev, sub, subdev].forEach(function(sock) {
            try {
                sock.close()
            }
            catch (err) {
                // No-op
            }
        })
    })
    server.listen(options.port)
    log.info('Listening on port websockets %d', options.port)
})
