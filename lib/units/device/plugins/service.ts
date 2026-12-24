import {KeyCodesMap} from '@u4/adbkit'
import util from 'util'
import syrup from '@devicefarmer/stf-syrup'
import wire from '../../../wire/index.js'
import wireutil from '../../../wire/util.js'
import devutil from '../../../util/devutil.js'
import keyutil from '../../../util/keyutil.js'
import * as streamutil from '../../../util/streamutil.js'
import logger from '../../../util/logger.js'
import * as ms from '../../../wire/messagestream.js'
import lifecycle from '../../../util/lifecycle.js'
import adb from '../support/adb.js'
import router from '../../base-device/support/router.js'
import push from '../../base-device/support/push.js'
import sdk from '../support/sdk.js'
import formFactor from '../support/form-factor.js'
import service from '../resources/service.js'
import {Duplex} from 'node:stream'
import EventEmitter from 'events'
import {quoteShellArg} from '../../../util/shell-quote.js'
import {createInputQueue} from './util/input-queue.js'
import {createPendingRequests} from './util/pending-requests.js'
import {
    PhysicalIdentifyMessage,
    KeyDownMessage,
    KeyUpMessage,
    KeyPressMessage,
    TypeMessage,
    RotateMessage,
    UnlockDeviceMessage
} from "../../../wire/wire.js";

// A phone leaves these keys to the app in front, which ignores them; its home screen does nothing.
const PHONE_KEYS = new Map([
    ['camera', 'android.media.action.STILL_IMAGE_CAMERA'],
    ['search', 'android.search.action.GLOBAL_SEARCH']
])

// Opening both takes two attempts. Every agent that ends right after its start costs one more.
const MAX_ATTEMPTS = 5
const AGENT_START_MS = 3000

interface Service {
    socket: Duplex | null
    writer: ms.DelimitingStream | null
    sock: string
}

export default syrup.serial()
    .dependency(adb)
    .dependency(router)
    .dependency(push)
    .dependency(sdk)
    .dependency(service)
    .dependency(devutil)
    .dependency(formFactor)
    .define(async(options, adb, router, push, sdk, apk, devutil, formFactor) => {
        const log = logger.createLogger('device:plugins:service')
        const requests = createPendingRequests()
        // While somebody uses the device, the app keeps its screen on. It forgets that when it has to start again.
        let isInUse = false
        const agent: Service = {
            socket: null,
            writer: null,
            sock: 'localabstract:stfagent'
        }

        const service: Service = {
            socket: null,
            writer: null,
            sock: 'localabstract:stfservice'
        }

        const stopAgent = () =>
            devutil.killProcsByComm('stf.agent', 'stf.agent')

        const callService = async(intent: string) => {
            const startServiceCmd = sdk.level < 26 ?
                'startservice' :
                'start-foreground-service'

            log.info('using \'%s\' command for API %s', startServiceCmd, sdk.level)

            let out: Duplex | null = null
            try {
                out = await adb.getDevice(options.serial).shell(util.format('am %s --user 0 %s', startServiceCmd, intent))
                const line = await streamutil.findLine(out, /^Error/) // reject if no errors in stdout
                if (!line?.includes('--user')) {
                    throw new Error(util.format('[first attempt] Service had an error: "%s"', line))
                }
            }
            catch (err: any) {
                if (err instanceof streamutil.NoSuchLineError) { // success
                    return true
                }
                throw err
            }
            finally {
                out?.end()
            }


            let command = util.format('am %s %s', startServiceCmd, intent)
            log.info('Stating service with command ' + command)

            out = await adb.getDevice(options.serial).shell(command)
            try {
                const line = await streamutil.findLine(out, /^Error/) // reject if no errors in stdout
                throw new Error(util.format('[second attempt] Service had an error: "%s"', line))
            }
            catch (err: any) {
                if (err instanceof streamutil.NoSuchLineError) { // success
                    return true
                }
                throw err
            }
            finally {
                out?.end()
                out = null
            }
        }

        const handleEnvelope = (data: Buffer<ArrayBuffer>) => {
            const envelope = apk.wire.Envelope.decode(data) as any
            if (envelope.id) {
                requests.answer(envelope.id, envelope.message)
                return
            }

            let message
            switch (envelope.type) {
            case apk.wire.MessageType.EVENT_AIRPLANE_MODE:
                message = apk.wire.AirplaneModeEvent.decode(envelope.message) as any
                push.send([
                    wireutil.global,
                    wireutil.envelope(new wire.AirplaneModeEvent(options.serial, message.enabled))
                ])
                plugin.emit('airplaneModeChange', message)
                break
            case apk.wire.MessageType.EVENT_BATTERY:
                message = apk.wire.BatteryEvent.decode(envelope.message)
                push.send([
                    wireutil.global,
                    wireutil.envelope(new wire.BatteryEvent(options.serial, message.status, message.health, message.source, message.level, message.scale, message.temp, message.voltage))
                ])
                plugin.emit('batteryChange', message)
                break
            case apk.wire.MessageType.EVENT_BROWSER_PACKAGE:
                message = apk.wire.BrowserPackageEvent.decode(envelope.message)
                plugin.emit('browserPackageChange', message)
                break
            case apk.wire.MessageType.EVENT_CONNECTIVITY:
                message = apk.wire.ConnectivityEvent.decode(envelope.message)
                push.send([
                    wireutil.global,
                    wireutil.envelope(new wire.ConnectivityEvent(options.serial, message.connected, message.type, message.subtype, message.failover, message.roaming))
                ])
                plugin.emit('connectivityChange', message)
                break
            case apk.wire.MessageType.EVENT_PHONE_STATE:
                message = apk.wire.PhoneStateEvent.decode(envelope.message)
                push.send([
                    wireutil.global,
                    wireutil.envelope(new wire.PhoneStateEvent(options.serial, message.state, message.manual, message.operator))
                ])
                plugin.emit('phoneStateChange', message)
                break
            case apk.wire.MessageType.EVENT_ROTATION:
                message = apk.wire.RotationEvent.decode(envelope.message)
                push.send([
                    wireutil.global,
                    wireutil.envelope(new wire.RotationEvent(options.serial, message.rotation))
                ])
                plugin.emit('rotationChange', message)
                break
            }
        }

        const runAgentCommand = (type: string, cmd: any) =>
            agent.writer?.write(new apk.wire.Envelope(null, type, cmd.encode()).encode())

        const runServiceCommand = async(type: string, cmd: any) => {
            if (!service.writer) {
                throw new Error('Mercury\'s app on the device is starting again')
            }

            // An answer without an id is an event.
            const id = 1 + Math.floor(Math.random() * 0xFFFFFF)
            service.writer.write(new apk.wire.Envelope(id, type, cmd.encode()).encode())

            return requests.add(id)
        }

        const keyEvent = (data: any) =>
            runAgentCommand(apk.wire.MessageType.DO_KEYEVENT, new apk.wire.KeyEventRequest(data))

        // The text goes through the device shell: quote it so it can never run as a command.
        // It may be a password, and adb repeats the command in its errors: keep it out of the log.
        const input = createInputQueue((text) =>
            adb.getDevice(options.serial).execOut('am broadcast -a ADB_INPUT_TEXT --es msg ' + quoteShellArg(text))
                .catch((err: any) => {
                    throw new Error(String(err?.message || err).split(' lastMessage:')[0])
                })
        )

        const opensApp = async(key: string) => {
            const action = formFactor.tv ? undefined : PHONE_KEYS.get(key)
            if (!action) {
                return false
            }
            const answer = await adb.getDevice(options.serial).execOut('am start -a ' + action)
            return !/^Error: /m.test(String(answer))
        }

        const sendKey = (event: any, key: string) =>
            input.key(async() => {
                if (event !== apk.wire.KeyEvent.PRESS || !await opensApp(key)) {
                    keyEvent({event, keyCode: keyutil.namedKey(key)})
                }
            })
                .catch((e: any) => log.warn(e.message))

        const plugin = new class extends EventEmitter {
            type = (text: string) => input.type(text)
            selectKeyboard = (): Promise<void> => apk.selectKeyboard()

            paste = async(text: string) => {
                try {
                    await this.setClipboard(text)
                }
                catch (err) {
                    // Android 10+ (and Samsung's Android 17 builds in particular) refuse clipboard
                    // writes from a background service. Mercury's ADB keyboard types the text instead.
                    log.warn('Clipboard refused (%s); typing the text instead', err instanceof Error ? err.message : err)
                    await this.type(text)
                    return
                }

                // Give it a little bit of time to settle.
                await new Promise(r => setTimeout(r, 500))
                keyEvent({
                    event: apk.wire.KeyEvent.PRESS,
                    keyCode: KeyCodesMap.KEYCODE_V,
                    ctrlKey: true
                })
            }

            copy = () => this.getClipboard()

            getDisplay = (id: string) =>
                runServiceCommand(apk.wire.MessageType.GET_DISPLAY, new apk.wire.GetDisplayRequest(id))
                    .then((data) => {
                        const response = apk.wire.GetDisplayResponse.decode(data)
                        if (response.success) {
                            return {
                                id: id,
                                width: response.width,
                                height: response.height,
                                xdpi: response.xdpi,
                                ydpi: response.ydpi,
                                fps: response.fps,
                                density: response.density,
                                rotation: response.rotation,
                                secure: response.secure,
                                size: Math.sqrt(Math.pow(response.width / response.xdpi, 2) +
                                    Math.pow(response.height / response.ydpi, 2))
                            }
                        }
                        throw new Error('Unable to retrieve display information')
                    })

            wake = () =>
                runAgentCommand(apk.wire.MessageType.DO_WAKE, new apk.wire.DoWakeRequest())

            rotate = (rotation: number) =>
                runAgentCommand(apk.wire.MessageType.SET_ROTATION, new apk.wire.SetRotationRequest(rotation, true))

            freezeRotation = (rotation: number) =>
                runAgentCommand(apk.wire.MessageType.SET_ROTATION, new apk.wire.SetRotationRequest(rotation, true))

            thawRotation = () =>
                runAgentCommand(apk.wire.MessageType.SET_ROTATION, new apk.wire.SetRotationRequest(0, false))

            version = () =>
                runServiceCommand(apk.wire.MessageType.GET_VERSION, new apk.wire.GetVersionRequest())
                    .then((data) => {
                        const response = apk.wire.GetVersionResponse.decode(data)
                        if (response.success) {
                            return response.version
                        }
                        throw new Error('Unable to retrieve version')
                    })

            unlock = () =>
                runServiceCommand(apk.wire.MessageType.SET_KEYGUARD_STATE, new apk.wire.SetKeyguardStateRequest(false))
                    .then((data) => {
                        const response = apk.wire.SetKeyguardStateResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to unlock device')
                        }
                    })

            lock = () =>
                runServiceCommand(apk.wire.MessageType.SET_KEYGUARD_STATE, new apk.wire.SetKeyguardStateRequest(true))
                    .then((data) => {
                        const response = apk.wire.SetKeyguardStateResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to lock device')
                        }
                    })

            acquireWakeLock = () => {
                isInUse = true
                return runServiceCommand(apk.wire.MessageType.SET_WAKE_LOCK, new apk.wire.SetWakeLockRequest(true))
                    .then((data) => {
                        const response = apk.wire.SetWakeLockResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to acquire WakeLock')
                        }
                    })
            }

            releaseWakeLock = () => {
                isInUse = false
                return runServiceCommand(apk.wire.MessageType.SET_WAKE_LOCK, new apk.wire.SetWakeLockRequest(false))
                    .then((data) => {
                        const response = apk.wire.SetWakeLockResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to release WakeLock')
                        }
                    })
            }

            identity = async() => {
                log.info('Calling Do Identify gRPC')
                const data = await runServiceCommand(apk.wire.MessageType.DO_IDENTIFY, new apk.wire.DoIdentifyRequest(options.serial))
                const response = apk.wire.DoIdentifyResponse.decode(data)
                if (!response.success) {
                    throw new Error('Unable to identify device')
                }
            }

            setClipboard = (text: string) =>
                runServiceCommand(apk.wire.MessageType.SET_CLIPBOARD, new apk.wire.SetClipboardRequest(apk.wire.ClipboardType.TEXT, text))
                    .then((data) => {
                        const response = apk.wire.SetClipboardResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to set clipboard')
                        }
                    })

            getClipboard = () =>
                runServiceCommand(apk.wire.MessageType.GET_CLIPBOARD, new apk.wire.GetClipboardRequest(apk.wire.ClipboardType.TEXT))
                    .then((data) => {
                        const response = apk.wire.GetClipboardResponse.decode(data)
                        if (response.success && response.type === apk.wire.ClipboardType.TEXT) {
                            return response.text
                        }
                        throw new Error('Unable to get clipboard')
                    })

            getBrowsers = () =>
                runServiceCommand(apk.wire.MessageType.GET_BROWSERS, new apk.wire.GetBrowsersRequest())
                    .then((data) => {
                        const response = apk.wire.GetBrowsersResponse.decode(data)
                        if (response.success) {
                            delete response.success
                            return response
                        }
                        throw new Error('Unable to get browser list')
                    })

            getMobileServices = () =>
                runServiceCommand(apk.wire.MessageType.GET_SERVICES, new apk.wire.GetServicesAvailabilityRequest())
                    .then((data) => {
                        const response = apk.wire.GetServicesAvailabilityResponse.decode(data)
                        if (response.success) {
                            delete response.success
                            return response
                        }
                        throw new Error('Unable to get mobile services')
                    })

            getProperties = (properties: any) =>
                runServiceCommand(apk.wire.MessageType.GET_PROPERTIES, new apk.wire.GetPropertiesRequest(properties))
                    .then(async(data) => {
                        const response = apk.wire.GetPropertiesResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to get properties')
                        }
                        const mapped = response.properties.reduce(
                            (acc: any, property: any) => {
                                acc[property.name] = property.value
                                return acc
                            }, {}
                        )

                        if (mapped.imei) {
                            return mapped
                        }

                        const props = await adb.getDevice(options.serial).getProperties()
                        const isHighSDK = Number(props['ro.build.version.sdk']) >= 24
                        const command = isHighSDK ?
                            "service call iphonesubinfo 1 | awk -F \"'\" '{print $2}' | sed '1 d' | tr -d '.' | awk '{print}' ORS= | xargs echo imei:" :
                            'service call iphonesubinfo 1 | cut -c 52-66 | tr -d \'.[:space:]\' | xargs echo imei:'

                        try {
                            const out = await adb.getDevice(options.serial).shell(command)
                            const line = await streamutil.findLine(out, (/^imei:/))
                            const splitedLine = line.split('imei: ')
                            if (splitedLine.length > 1) {
                                mapped.imei = line.split('imei: ')[1]
                            }
                            else {
                                mapped.imei = 'secured'
                            }
                            return mapped
                        }
                        catch (err: any) {
                            log.error('Get device properties error: %s', err.message)
                            log.info('setting secured imei because of error')
                            mapped.imei = 'secured'
                            return mapped
                        }
                    })

            getAccounts = (data: any) =>
                runServiceCommand(apk.wire.MessageType.GET_ACCOUNTS, new apk.wire.GetAccountsRequest({type: data.type}))
                    .then((data) => {
                        const response = apk.wire.GetAccountsResponse.decode(data)
                        if (!response.success) {
                            throw new Error('No accounts returned')
                        }
                        return response.accounts
                    })

            removeAccount = async(data: any) => {
                const cmdData = await runServiceCommand(apk.wire.MessageType.DO_REMOVE_ACCOUNT, new apk.wire.DoRemoveAccountRequest({
                    type: data.type,
                    account: data.account
                }))

                const response = apk.wire.DoRemoveAccountResponse.decode(cmdData)
                if (!response.success) {
                    throw new Error('Unable to remove account')
                }
                return true
            }

            addAccountMenu = () =>
                runServiceCommand(apk.wire.MessageType.DO_ADD_ACCOUNT_MENU, new apk.wire.DoAddAccountMenuRequest())
                    .then((data) => {
                        const response = apk.wire.DoAddAccountMenuResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to show add account menu')
                        }
                        return true
                    })

            cleanupBondedBluetoothDevices = () =>
                runServiceCommand(apk.wire.MessageType.DO_CLEAN_BLUETOOTH_BONDED_DEVICES, new apk.wire.DoCleanBluetoothBondedDevicesRequest())
                    .then((data) => {
                        const response = apk.wire.DoCleanBluetoothBondedDevicesResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to clean bluetooth bonded devices')
                        }
                        return true
                    })

            setRingerMode = (mode: number) =>
                runServiceCommand(apk.wire.MessageType.SET_RINGER_MODE, new apk.wire.SetRingerModeRequest(mode))
                    .then((data) => {
                        const response = apk.wire.SetRingerModeResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to set ringer mode')
                        }
                    })

            getRingerMode = () =>
                runServiceCommand(apk.wire.MessageType.GET_RINGER_MODE, new apk.wire.GetRingerModeRequest())
                    .then((data) => {
                        const response = apk.wire.GetRingerModeResponse.decode(data)

                        // The response has the number of the mode, its users want the name.
                        const ringerMode = Object.keys(apk.wire.RingerMode)
                            .find(name => apk.wire.RingerMode[name] === response.mode)

                        if (!response.success) {
                            throw new Error('Unable to get ringer mode')
                        }

                        return ringerMode
                    })

            setWifiEnabled = (enabled: boolean) =>
                runServiceCommand(apk.wire.MessageType.SET_WIFI_ENABLED, new apk.wire.SetWifiEnabledRequest(enabled))
                    .then((data) => {
                        const response = apk.wire.SetWifiEnabledResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to set Wifi')
                        }
                    })

            getWifiStatus = () =>
                runServiceCommand(apk.wire.MessageType.GET_WIFI_STATUS, new apk.wire.GetWifiStatusRequest())
                    .then((data) => {
                        const response = apk.wire.GetWifiStatusResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to get Wifi status')
                        }
                        return response.status
                    })

            sendCommand = function(command: string) {
                log.info('Executing shell command ' + command + ' on ' + options.serial)
                return devutil.executeShellCommand(command)
            }

            setBluetoothEnabled = (enabled: boolean) =>
                runServiceCommand(apk.wire.MessageType.SET_BLUETOOTH_ENABLED, new apk.wire.SetBluetoothEnabledRequest(enabled))
                    .then((data) => {
                        const response = apk.wire.SetBluetoothEnabledResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to set Bluetooth')
                        }
                    })

            cleanBluetoothBonds = () =>
                runServiceCommand(apk.wire.MessageType.DO_CLEAN_BLUETOOTH_BONDED_DEVICES, new apk.wire.DoCleanBluetoothBondedDevicesRequest())
                    .then((data) => {
                        const response = apk.wire.DoCleanBluetoothBondedDevicesResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to clean Bluetooth bonded devices')
                        }
                    })

            getBluetoothStatus = () =>
                runServiceCommand(apk.wire.MessageType.GET_BLUETOOTH_STATUS, new apk.wire.GetBluetoothStatusRequest())
                    .then((data) => {
                        const response = apk.wire.GetBluetoothStatusResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to get Bluetooth status')
                        }
                        return response.status
                    })

            getSdStatus = () =>
                runServiceCommand(apk.wire.MessageType.GET_SD_STATUS, new apk.wire.GetSdStatusRequest())
                    .then((data) => {
                        const response = apk.wire.GetSdStatusResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to get SD card status')
                        }
                        return response.mounted
                    })

            pressKey = (key: string) => {
                keyEvent({event: apk.wire.KeyEvent.PRESS, keyCode: keyutil.namedKey(key)})
                return true
            }

            setMasterMute = (enabled: boolean) =>
                runServiceCommand(apk.wire.MessageType.SET_MASTER_MUTE, new apk.wire.SetMasterMuteRequest(enabled))
                    .then((data) => {
                        const response = apk.wire.SetMasterMuteResponse.decode(data)
                        if (!response.success) {
                            throw new Error('Unable to set master mute')
                        }
                    })

            unlockDevice = async() => {
                await devutil.executeShellCommand('input text ' + options.deviceCode)
                await devutil.executeShellCommand('input keyevent 66')
            }
        }()

        const closeAgent = () => {
            agent.socket = null
            agent.writer = null
        }

        const openAgent = async() => {
            log.info('Launching agent')

            await stopAgent()
            await devutil.ensureUnusedLocalSocket(agent.sock)

            // @ts-ignore
            const out = await adb.getDevice(options.serial).shell(util.format("CLASSPATH='%s' exec app_process /system/bin '%s'", apk.path, apk.main))
            streamutil.talk(log, 'Agent says: "%s"', out)

            const socket: Duplex = await devutil.waitForLocalSocket(agent.sock)
            agent.writer = new ms.DelimitingStream()
            agent.writer.pipe(socket)
            agent.socket = socket

            socket.on('error', (err: any) => {
                if (agent.socket === socket) {
                    log.fatal('Agent connection had an error: %s', err.message)
                    lifecycle.fatal()
                }
            })

            // It may end again right away, and the app is started only after an agent that stays.
            await new Promise<void>(resolve => {
                const timer = setTimeout(resolve, AGENT_START_MS)
                socket.once('end', () => {
                    clearTimeout(timer)
                    // Another one may have taken its place, then this end is no news.
                    if (agent.socket === socket) {
                        closeAgent()
                        openAgain('Agent')
                    }
                    resolve()
                })
            })
        }

        // The APK should be up to date at this point. If it was reinstalled, the
        // service should have been automatically stopped while it was happening.
        // So, we should be good to go.
        const openService = async() => {
            log.info('Launching service')

            await callService(util.format("-a '%s' -n '%s'", apk.startIntent.action, apk.startIntent.component))

            const socket: Duplex = await devutil.waitForLocalSocket(service.sock)
            const reader = socket.pipe(new ms.DelimitedStream())
            reader.on('data', data => handleEnvelope(data))

            service.writer = new ms.DelimitingStream()
            service.writer.pipe(socket)
            service.socket = socket

            const handleEnd = () => {
                if (service.socket !== socket) {
                    return
                }
                requests.failAll(new Error('The connection to Mercury\'s app on the device has ended'))
                reader.removeAllListeners()
                service.writer = null
                service.socket = null
                closeAgent() // It starts anew together with the app.
                openAgain('Service')
            }
            socket.once('end', handleEnd)
            socket.on('error', handleEnd)

            if (isInUse) {
                plugin.acquireWakeLock()
                    .catch((err: any) => log.warn('The screen may go off, the app could not keep it on: %s', err?.message || err))
                // When the app was stopped by force, Android has chosen another keyboard.
                plugin.selectKeyboard()
            }
        }

        const openMissing = async() => {
            for (let attempt = 1; !agent.socket || !service.socket; attempt++) {
                if (attempt > MAX_ATTEMPTS) {
                    throw new Error('It ends again right after its start')
                }
                await (agent.socket ? openService() : openAgent())
            }
        }

        // Often both connections end together, or one ends while the other is being opened. So there is one opening
        // for both, and it goes on until nothing is missing.
        let opening: Promise<void> | null = null
        const openBoth = () => opening ??= openMissing().finally(() => {
            opening = null
        })

        const openAgain = async(name: string) => {
            if (opening) {
                return
            }
            const startTime = Date.now()
            log.important('%s connection ended, attempting to relaunch', name)
            try {
                await openBoth()
                log.important('%s relaunched in %sms', name, Date.now() - startTime)
            }
            catch (err: any) {
                log.fatal('%s connection could not be relaunched: %s', name, err?.message)
                lifecycle.fatal()
            }
        }

        await openBoth()

        // Only now: when the app starts again later, somebody may be using the device.
        await devutil.executeShellCommand('settings put system screen_brightness 0')
        await devutil.executeShellCommand('settings put system screen_brightness_mode 0')
        // Turns the screen of an idle phone off. On a TV the power key means standby, which
        // can shut its network down, and this connection with it.
        if (!formFactor.tv) {
            await devutil.executeShellCommand('input keyevent 26')
        }

        router
            .on(PhysicalIdentifyMessage, (channel) => {
                plugin.identity()
                    .catch((e: any) => log.warn('Could not show which device this is: %s', e?.message || e))
                push.send([
                    channel,
                    wireutil.reply(options.serial).okay()
                ])
            })
            .on(KeyDownMessage, (channel, message) => sendKey(apk.wire.KeyEvent.DOWN, message.key))
            .on(KeyUpMessage, (channel, message) => sendKey(apk.wire.KeyEvent.UP, message.key))
            .on(KeyPressMessage, (channel, message) => sendKey(apk.wire.KeyEvent.PRESS, message.key))
            .on(TypeMessage, (channel, message) =>
                plugin.type(message.text)
                    .catch((e: any) => log.warn('Could not type the text: %s', e?.message || e))
            )
            .on(RotateMessage, (channel, message) =>
                plugin.rotate(message.rotation)
            )
            .on(UnlockDeviceMessage, (channel, message) =>
                plugin.unlockDevice()
                    .catch((e: any) => log.warn('Could not unlock the device: %s', e?.message || e))
            )
        return plugin
    })
