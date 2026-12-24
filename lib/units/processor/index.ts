import {startLogs} from '../log/mercury.js'
import Promise from 'bluebird'
import logger from '../../util/logger.js'
import wire from '../../wire/index.js'
import {WireRouter} from '../../wire/router.js'
import wireutil from '../../wire/util.js'
import db from '../../db/index.js'
import dbapi from '../../db/models/all/index.js'
import lifecycle from '../../util/lifecycle.js'
import srv from '../../util/srv.js'
import * as zmqutil from '../../util/zmqutil.js'
import UserModel from '../../db/models/user/index.js'
import DeviceModel from '../../db/models/device/index.js'
import GroupModel from '../../db/models/group/index.js'
import BuildModel from '../../db/models/build/index.js'
import UsageModel from '../../db/models/usage/index.js'
import {
    UserChangeMessage,
    GroupChangeMessage,
    DeviceGroupChangeMessage,
    GroupUserChangeMessage,
    DeviceHeartbeatMessage,
    DeviceLogMessage,
    TransactionProgressMessage,
    TransactionDoneMessage,
    TransactionTreeMessage,
    DeviceLogcatEntryMessage,
    TemporarilyUnavailableMessage,
    UpdateRemoteConnectUrl,
    InstalledApplications,
    DeviceIntroductionMessage,
    InitializeIosDeviceState,
    DevicePresentMessage,
    DeviceAbsentMessage,
    DeviceStatusMessage,
    DeviceReadyMessage,
    JoinGroupByAdbFingerprintMessage,
    AdbKeySeenMessage,
    JoinGroupByVncAuthResponseMessage,
    ConnectStartedMessage,
    ConnectStoppedMessage,
    JoinGroupMessage,
    LeaveGroupMessage,
    DeviceBookedMessage,
    DeviceIdentityMessage,
    AirplaneModeEvent,
    BatteryEvent,
    DeviceBrowserMessage,
    ConnectivityEvent,
    PhoneStateEvent,
    RotationEvent,
    CapabilitiesMessage,
    ReverseForwardsEvent,
    UpdateIosDevice,
    SdkIosVersion,
    SizeIosDevice,
    DeviceTypeMessage,
    DeleteDevice,
    GetServicesAvailabilityMessage,
    DeviceRegisteredMessage, GetPresentDevices, DeviceGetIsInOrigin, GetDeadDevices, DeviceIosIntroductionMessage,
    AutomationAliveMessage
} from '../../wire/wire.js'

interface Options {
    name: string
    endpoints: {
        appDealer: string[]
        devDealer: string[]
    }
    publicIp: string
}

export default db.ensureConnectivity(async(options: Options) => {
    const log = logger.createLogger('processor')
    if (options.name) {
        logger.setGlobalIdentifier(options.name)
    }

    await db.connect()
    const record = startLogs(db.collection('mercuryLogs'), logger, 'processor')

    // App side
    const appDealer = zmqutil.socket('dealer')
    await Promise.all(options.endpoints.appDealer.map(async(endpoint: string) => {
        try {
            return await srv.resolve(endpoint).then((records) =>
                srv.attempt(records, (record) => {
                    log.info('App dealer connected to "%s"', record.url)
                    appDealer.connect(record.url)
                    return true
                })
            )
        }
        catch (err: any) {
            log.fatal('Unable to connect to app dealer endpoint %s', err?.message)
            lifecycle.fatal()
        }
    }))

    // Device side
    const devDealer = zmqutil.socket('dealer')
    appDealer.on('message', (channel, data) => {
        devDealer.send([channel, data])
    })

    const reply = wireutil.reply(wireutil.global)
    await Promise.all(options.endpoints.devDealer.map(async(endpoint: string) => {
        try {
            return await srv.resolve(endpoint).then((records) =>
                srv.attempt(records, (record) => {
                    log.info('Device dealer connected to "%s"', record.url)
                    devDealer.connect(record.url)
                    return true
                })
            )
        }
        catch (err: any) {
            log.fatal('Unable to connect to dev dealer endpoint %s', err?.message)
            lifecycle.fatal()
        }
    }))

    const defaultWireHandler =
        (channel: string, _: any, data: any) =>
            appDealer.send([channel, data])

    // It hears nothing but what comes back from here. One that does not know that a device has said
    // goodbye reports it lost half a minute later, when it may be back in use.
    const tellReaper = (channel: string, data: any) => devDealer.send([channel, data])

    const router = new WireRouter()
        .on(UserChangeMessage, defaultWireHandler)
        .on(GroupChangeMessage, defaultWireHandler)
        .on(DeviceGroupChangeMessage, defaultWireHandler)
        .on(GroupUserChangeMessage, defaultWireHandler)
        .on(DeviceLogMessage, (_, message) => record(message))
        .on(TransactionProgressMessage, defaultWireHandler)
        .on(TransactionDoneMessage, defaultWireHandler)
        .on(TransactionTreeMessage, defaultWireHandler)
        .on(DeviceLogcatEntryMessage, defaultWireHandler)
        .on(TemporarilyUnavailableMessage, defaultWireHandler)
        .on(UpdateRemoteConnectUrl, defaultWireHandler)
        .on(InstalledApplications, defaultWireHandler)
        .on(DeviceIntroductionMessage, async (channel, message, data) => {
            await dbapi.saveDeviceInitialState(message.serial, message)
            tellReaper(channel, data)
            devDealer.send([
                message.provider!.channel,
                wireutil.pack(DeviceRegisteredMessage, {serial: message.serial})
            ])
            appDealer.send([channel, data])
        })
        .on(DeviceIosIntroductionMessage, async(channel, message, data) => {
            await dbapi.saveIosDeviceInitialState(options.publicIp, message)
            tellReaper(channel, data)
            devDealer.send([
                message.provider!.channel,
                wireutil.pack(DeviceRegisteredMessage, {serial: message.serial})
            ])
        })
        .on(InitializeIosDeviceState, async (channel, message, data) => {
            await dbapi.initializeIosDeviceState(options.publicIp, message)
            appDealer.send([channel, data])
        })
        .on(DevicePresentMessage, async (channel, message, data) => {
            const {matchedCount} = await dbapi.setDevicePresent(message.serial)
            if (!matchedCount) {
                // It was silent for so long that it was forgotten. Its worker ends when it hears this,
                // and with the next one the device is introduced again.
                devDealer.send([channel, wireutil.pack(DeleteDevice, {serial: message.serial})])
                return
            }
            record({serial: message.serial, tag: 'device', priority: 3, message: 'Device connected'})
            appDealer.send([channel, data])
            // It may still have the user whose session ended here when it fell silent.
            devDealer.send([channel, data])
        })
        .on(DeviceAbsentMessage, async (channel, message, data) => {
            tellReaper(channel, data)
            record({serial: message.serial, tag: 'device', priority: 5, message: 'Device disconnected'})
            await dbapi.setDeviceAbsent(message.serial)
            await UsageModel.finishUsageSession(message.serial, 'absent')
            appDealer.send([channel, data])
        })
        .on(DeviceStatusMessage, (channel, message, data) => {
            dbapi.saveDeviceStatus(message.serial, message.status, message.reason)
            appDealer.send([channel, data])
        })
        .on(DeviceReadyMessage, async (channel, message, data) => {
            record({serial: message.serial, tag: 'device', priority: 3, message: 'Device ready'})
            await dbapi.setDeviceReady(message.serial, message.channel)
            devDealer.send([message.channel, wireutil.envelope(new wire.ProbeMessage())])
            appDealer.send([channel, data])
        })
        .on(JoinGroupByAdbFingerprintMessage, async (channel, message) => {
            try {
                const user = await UserModel.lookupUserByAdbFingerprint(message.fingerprint)
                if (user) {
                    devDealer.send([
                        channel,
                        wireutil.envelope(new wire.AutoGroupMessage(new wire.OwnerMessage(user.email, user.name, user.group), message.fingerprint))
                    ])
                    return
                }
                appDealer.send([
                    message.currentGroup,
                    wireutil.envelope(new wire.JoinGroupByAdbFingerprintMessage(message.serial, message.fingerprint, message.comment))
                ])
            } catch (err: any) {
                log.error('Unable to lookup user by ADB fingerprint "%s": %s', message.fingerprint, err?.message)
            }
        })
        .on(AdbKeySeenMessage, async (_, {fingerprint, publicKey}) => {
            try {
                await UserModel.completeUserAdbKey(fingerprint, publicKey)
            } catch (err: any) {
                log.error('Unable to store the ADB key of fingerprint "%s": %s', fingerprint, err?.message)
            }
        })
        .on(JoinGroupByVncAuthResponseMessage, async (channel, message) => {
            try {
                const user = await dbapi.lookupUserByVncAuthResponse(message.response, message.serial)
                if (user) {
                    devDealer.send([
                        channel,
                        wireutil.envelope(new wire.AutoGroupMessage(new wire.OwnerMessage(user.email, user.name, user.group), message.response))
                    ])
                    return
                }

                appDealer.send([
                    message.currentGroup,
                    wireutil.envelope(new wire.JoinGroupByVncAuthResponseMessage(message.serial, message.response))
                ])
            } catch (err: any) {
                log.error('Unable to lookup user by VNC auth response "%s": %s', message.response, err?.message)
            }
        })
        .on(ConnectStartedMessage, async (channel, message, data) => {
            await dbapi.setDeviceConnectUrl(message.serial, message.url)
            appDealer.send([channel, data])
        })
        .on(ConnectStoppedMessage, async (channel, message, data) => {
            await dbapi.unsetDeviceConnectUrl(message.serial)
            appDealer.send([channel, data])
        })
        .on(JoinGroupMessage, async (channel, message, data) => {
            await Promise.all([ // @ts-ignore
                dbapi.setDeviceState(message.serial, message),
                dbapi.sendEvent(`device_${message.usage || 'use'}`
                    , {}
                    , {deviceSerial: message.serial, userEmail: message.owner!.email, groupId: message.owner!.group}
                    , Date.now()
                ),
                UsageModel.startUsageSession(message.serial, message.owner, message.usage)
            ])
            appDealer.send([channel, data])
        })
        .on(LeaveGroupMessage, async (channel, message, data) => {
            const device = await DeviceModel.loadDeviceBySerial(message.serial)
            const buildIds = new Set<string>()
            if (message.owner!.group) {
                buildIds.add(message.owner!.group)
            }
            if (device?.group?.id) {
                buildIds.add(device.group.id)
            }
            await dbapi.setDeviceState(message.serial, {owner: null, usage: null, timeout: 0})
            await BuildModel.clearDeviceAutomationAlive(message.serial)
            await dbapi.sendEvent('device_leave'
                , {}
                , {deviceSerial: message.serial, userEmail: message.owner!.email, groupId: message.owner!.group}
                , Date.now()
            )
            await UsageModel.finishUsageSession(message.serial, message.reason || 'leave')
            await Promise.all([...buildIds].map(buildId => BuildModel.finishBuildIfInactive(buildId)))
            appDealer.send([channel, data])
        })
        .on(DeviceBookedMessage, async (channel, message, data) => {
            await dbapi.enhanceStatusChangedAt(message.serial, message.duration)
            appDealer.send([channel, data])
        })
        .on(DeviceGetIsInOrigin, async (channel, message) => {
            const device = await DeviceModel.loadDeviceBySerial(message.serial)
            const isInOrigin = device ? device.group.id === device.group.origin : false
            devDealer.send([
                channel,
                reply.okay('success', {isInOrigin})
            ])
        })
        .on(DeviceIdentityMessage, (channel, message, data) => {
            dbapi.saveDeviceIdentity(message.serial, message)
            appDealer.send([channel, data])
        })
        .on(AirplaneModeEvent, (channel, message, data) => {
            dbapi.setDeviceAirplaneMode(message.serial, message.enabled)
            appDealer.send([channel, data])
        })
        .on(BatteryEvent, (channel, message, data) => {
            dbapi.setDeviceBattery(message.serial, message)
            appDealer.send([channel, data])
        })
        .on(DeviceBrowserMessage, (channel, message, data) => {
            dbapi.setDeviceBrowser(message.serial, message)
            appDealer.send([channel, data])
        })
        .on(ConnectivityEvent, (channel, message, data) => {
            dbapi.setDeviceConnectivity(message.serial, message)
            appDealer.send([channel, data])
        })
        .on(PhoneStateEvent, (channel, message, data) => {
            dbapi.setDevicePhoneState(message.serial, message)
            appDealer.send([channel, data])
        })
        .on(RotationEvent, (channel, message, data) => {
            dbapi.setDeviceRotation(message)
            appDealer.send([channel, data])
        })
        .on(CapabilitiesMessage, (channel, message, data) => {
            dbapi.setDeviceCapabilities(message)
            appDealer.send([channel, data])
        })
        .on(ReverseForwardsEvent, (channel, message, data) => {
            dbapi.setDeviceReverseForwards(message.serial, message.forwards)
            appDealer.send([channel, data])
        })
        .on(UpdateIosDevice, async(channel, message, data) => {
            await dbapi.updateIosDevice(message)
            appDealer.send([channel, data])
        })
        .on(SdkIosVersion, (channel, message, data) => {
            dbapi.setDeviceIosVersion(message)
        })
        .on(SizeIosDevice, (channel, message, data) => {
            dbapi.sizeIosDevice(message.id, message.height, message.width, message.scale)
            appDealer.send([channel, data])
        })
        .on(DeviceTypeMessage, (channel, message, data) => {
            dbapi.setDeviceType(message.serial, message.type)
        })
        .on(GetServicesAvailabilityMessage, (channel, message, data) => {
            dbapi.setDeviceServicesAvailability(message.serial, message)
            appDealer.send([channel, data])
        })
        .on(GetPresentDevices, async (channel, message, data) => {
            const devices = await DeviceModel.loadPresentDevices()
                .then(devices => devices.map(d => d.serial))
            devDealer.send([
                channel,
                reply.okay('success', {devices})
            ])
        })
        .on(AutomationAliveMessage, async (channel, message) => {
            try {
                await BuildModel.markDeviceAutomationAlive(message.serial, message.group)
            } catch (err: any) {
                log.error('Failed to record automation alive for %s: %s', message.serial, err?.message)
            }
        })
        .on(DeviceHeartbeatMessage, (channel, message, data) => {
            tellReaper(channel, data)
        })
        .on(GetDeadDevices, async(channel, message, data) => {
            const deadDevices = await DeviceModel.getDeadDevice(message.time)
            devDealer.send([
                channel,
                reply.okay('success', {deadDevices})
            ])
        })
        .on(DeleteDevice, async(channel, {serial}) => {
            try {
                await DeviceModel.deleteDevice(serial)
                await GroupModel.removeOriginGroupDevice(await GroupModel.getRootGroup(), serial)
            } catch (err: any) {
                log.error('Could not remove the device %s: %s', serial, err?.message)
            }
        })
        .handler();

    devDealer.on('message', router)

    lifecycle.observe(() => {
        ;[appDealer, devDealer].forEach(function(sock) {
            try {
                sock.close()
            }
            catch (err: any) {
                log.error('Error while closing socket "%s"', err?.message)
            }
        })
    })
})
