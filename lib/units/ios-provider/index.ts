import _ from 'lodash'
import logger from '../../util/logger.js'
import lifecycle from '../../util/lifecycle.js'
import * as usbmux from '@irdk/usbmux'
import {openNetworkPort, openPort} from './redirect-ports.js'
import {createUsbDetachGuard} from './usb-detach-guard.js'
import {watchUsbmux} from './usbmux-listener.js'
import {Esp32Touch} from '../ios-device/plugins/touch/esp32touch.js'
import {parseAppleTvs, watchAppleTvs} from '../ios-device/plugins/util/apple-tv.js'
import {speakForWaitingDevices} from '../provider/waiting-devices.js'
import IOSSimObserver from './IOSSimObserver.js'
import {ChildProcess} from 'node:child_process'
import {ProcessManager, ResourcePool} from '../../util/ProcessManager.js'
import wireutil from '../../wire/util.js'
import {
    DeviceRegisteredMessage,
    DeviceAbsentMessage,
    DeviceLogMessage,
    DeviceStatusMessage,
    DeviceIosIntroductionMessage,
    DeviceTypeMessage,
    ProviderIosMessage,
    UpdateIosDevice,
    DeviceStatus
} from '../../wire/wire.js'
import srv from '../../util/srv.js'
import * as zmqutil from '../../util/zmqutil.js'
import {WireRouter} from "../../wire/router.js";

// What a worker tells before it has a connection of its own to the farm
interface WorkerMessage {
    identity?: {name: string, platform: string, version: string, architecture: string, type: string}

    // Why it ends, if somebody can do something about it
    problem?: string
    text?: string
    retryAfterMs?: number
}

// Device-specific context for process management
interface DeviceContext {
    udid: string
    isSimulator: boolean
    trouble?: WorkerMessage

    // Current addresses of a device usbmuxd cannot reach (Apple TV)
    getHosts?: () => string[]
    register: Promise<void>
    resolveRegister?: () => void
    wdaStopForwarding?: () => Promise<void>
    screenStopForwarding?: () => Promise<void>
}

interface ResourceType {
    screenListenPort: number
    screenPort: number
    connectPort: number
    wdaPort: number
}

// Type from @serialport/bindings-interface
interface PortInfo {
    path: string
    manufacturer: string | undefined
    serialNumber: string | undefined
    pnpId: string | undefined
    locationId: string | undefined
    productId: string | undefined
    vendorId: string | undefined
}

type DeviceHandler = (udid: string, simulator: boolean) => any | Promise<any>

interface Options {
    name: string
    wdaPorts: number[]
    screenListenPorts: number[]
    screenWsPorts: number[]
    connectPorts: number[]
    usbmuxPath: string
    filter: null | ((serial: string) => boolean)
    screenWsUrlPattern: string
    allowSimulators: boolean

    // Names or UDIDs of Apple TVs on the network, or "all"
    appleTvs?: string
    killTimeout: number
    heartbeatInterval: number
    endpoints: {
        push: string[]
        sub: string[]
    }
    fork: (serial: string, opts: {
        wdaPort: number
        screenPort: number
        screenListenPort: number
        connectPort: number
        isSimulator: boolean
        esp32Path?: string
    }) => ChildProcess
}

export default async (options: Options): Promise<void> => {
    const log = logger.createLogger('ios-provider')

    // Startup timeout for device process
    const STARTUP_TIMEOUT_MS = 10 * 60 * 1000
    const BASE_DELAY = 10_000
    const USB_WATCHDOG_INTERVAL_MS = 4_000
    // Tolerate short usbmux hiccups before forcing device detach.
    const USB_MISSING_THRESHOLD = 5
    const ESP32_DISABLED = ['1', 'true', 'yes'].includes(String(process.env.IOS_DISABLE_ESP32 || '').toLowerCase())

    let usedEsp32: PortInfo[] = []
    let curEsp32: PortInfo[] = []

    // TODO: refactoring needed
    let espTimer: NodeJS.Timeout
    let usbWatchdogTimer: NodeJS.Timeout
    const missingUsbChecks = new Map<string, number>()

    const resolveUdid = (device: any): string => {
        if (!device) return ''
        if (typeof device === 'string') return device.trim()

        return (
            device.udid ||
            device.serial ||
            device.serialNumber ||
            device.SerialNumber ||
            device?.properties?.serial ||
            device?.properties?.serialNumber ||
            device?.properties?.SerialNumber ||
            device?.Properties?.serial ||
            device?.Properties?.serialNumber ||
            device?.Properties?.SerialNumber ||
            ''
        ).toString().trim()
    }
    const espObserver = async() => {
        if (ESP32_DISABLED) {
            return
        }

        // Listen for iMouseDevices
        const newDevices = await Esp32Touch.listPorts() as PortInfo[]
        const diffAdd = _.differenceBy(newDevices, curEsp32, 'path')
        const diffRemove = _.differenceBy(curEsp32, newDevices, 'path')

        diffAdd.forEach((dev) => {
            log.info(
                `Added ESP32 to the pool. path=%s, productId=%s, manufacturer=%s`,
                dev.path, dev.productId, dev.manufacturer
            )
        })

        diffRemove.forEach((dev) => {
            log.info(
                `Removed ESP32 from the pool. path=%s, productId=%s, manufacturer=%s`,
                dev.path, dev.productId, dev.manufacturer
            )
        })

        curEsp32 = newDevices
        espTimer = setTimeout(() => espObserver(), 2500)
    }

    const solo = wireutil.makePrivateChannel()

    // Output
    const push = zmqutil.socket('push')
    try {
        await Promise.all(options.endpoints.push.map(async(endpoint) => {
            const records = await srv.resolve(endpoint)
            return srv.attempt(records, (record) => {
                log.info('Sending output to "%s"', record.url)
                push.connect(record.url)
            })
        }))
    }
    catch (err) {
        log.fatal('Unable to connect to push endpoint: %s', err)
        lifecycle.fatal()
    }

    // Input
    const sub = zmqutil.socket('sub')
    try {
        await Promise.all(options.endpoints.sub.map(async(endpoint) => {
            const records = await srv.resolve(endpoint)
            return srv.attempt(records, (record) => {
                log.info('Receiving input to "%s"', record.url)
                sub.connect(record.url)
            })
        }))

        log.info('Subscribing to permanent channel "%s"', solo)
        sub.subscribe(solo)
    }
    catch (err) {
        log.fatal('Unable to connect to sub endpoint: %s', err)
        lifecycle.fatal()
    }

    // Resource pool for port allocation
    const portPool = new ResourcePool<ResourceType>(
        options.wdaPorts.map((wdaPort, i) => ({
            screenListenPort: options.screenListenPorts[i],
            connectPort: options.connectPorts[i],
            screenPort: options.screenWsPorts[i],
            wdaPort
    })))

    // Create ProcessManager for device workers
    const processManager = new ProcessManager<DeviceContext, ResourceType>({
        spawn: async(id, context, [resource]) => {
            context.trouble = undefined
            push.send([
                wireutil.global,
                wireutil.pack(DeviceStatusMessage, {serial: id, status: DeviceStatus.PREPARING})
            ])
            log.info('Spawning device process "%s" with ports [%s]', id, Object.values(resource).join(', '))
            // An Apple TV has no pointer an ESP32 mouse could move.
            const esp32ToUse = ESP32_DISABLED || context.getHosts ? undefined : _.sample(_.differenceBy(curEsp32, usedEsp32, 'path'))
            if (esp32ToUse) {
                usedEsp32.push(esp32ToUse)
                log.info(`Using ${esp32ToUse.path} ESP32`)
            }

            if (!context.isSimulator) {
                log.info(`Starting port forwarding for device ${id}`)

                const open = (devicePort: number, listenPort: number) => context.getHosts ?
                    openNetworkPort(devicePort, listenPort, id, context.getHosts) :
                    openPort(devicePort, listenPort, id, options.usbmuxPath)
                const forwards = await Promise.allSettled([
                    open(8100, resource.wdaPort),
                    open(9100, resource.screenPort)
                ])
                const failed = forwards.find((f): f is PromiseRejectedResult => f.status === 'rejected')
                if (failed) {
                    // Release the relay that did open so the retry can bind its port again.
                    await Promise.allSettled(forwards.map(f => f.status === 'fulfilled' ? f.value() : undefined))
                    throw failed.reason
                }
                const [wdaStopForwarding, screenStopForwarding] = forwards.map(f => (f as PromiseFulfilledResult<() => Promise<void>>).value)

                context.wdaStopForwarding = wdaStopForwarding
                context.screenStopForwarding = screenStopForwarding
            }

            return options.fork(id, {
                ...resource,
                isSimulator: context.isSimulator,
                esp32Path: ESP32_DISABLED ? undefined : esp32ToUse?.path
            })
        },
        onReady: (id, context) => {
            log.info('iOS Device process "%s" is ready', id)
            context.trouble = undefined

            // The worker reports PREPARING (6) while WDA boots. Announce ONLINE on
            // every ready, including ProcessManager crash restarts, otherwise the
            // device stays PREPARING and cannot be booked for automation.
            push.send([
                wireutil.global,
                wireutil.pack(DeviceStatusMessage, {
                    serial: id,
                    status: wireutil.toDeviceStatus('device')
                })
            ])
        },
        onMessage: (id, context, message: WorkerMessage) => {
            const {identity} = message
            if (identity) {
                // Its worker may need minutes, or somebody's help, until it speaks for itself.
                push.send([wireutil.global, wireutil.pack(UpdateIosDevice, {
                    id,
                    name: identity.name,
                    platform: identity.platform,
                    architecture: identity.architecture,
                    sdk: identity.version,
                    service: {hasAPNS: true}
                })])
                push.send([wireutil.global, wireutil.pack(DeviceTypeMessage, {serial: id, type: identity.type})])
            }
            if (message.problem) {
                context.trouble = message
                push.send([wireutil.global, wireutil.pack(DeviceStatusMessage, {
                    serial: id, status: DeviceStatus.PREPARING, reason: message.problem
                })])
            }
        },
        restartDelay: (id, context) => context.trouble?.retryAfterMs,
        onError: async(id, context, error) => {
            log.error('iOS Device process "%s" error: %s', id, error.message)
            push.send([wireutil.global, wireutil.pack(DeviceLogMessage, {
                serial: id, timestamp: Date.now() / 1000, pid: process.pid,
                priority: error.name === 'ExitError' ? 7 : 6,
                tag: 'ios-provider', identifier: id, message: 'Device worker failed: ' + (context.trouble?.text || error.message)
            })])
            // The next worker starts without the session of this one, and Mercury may have forgotten the device.
            register(id).catch(() => {})

            // Ensure stale forwarders are removed before ProcessManager restarts the worker.
            const stops = [context.wdaStopForwarding?.(), context.screenStopForwarding?.()]
            context.wdaStopForwarding = undefined
            context.screenStopForwarding = undefined
            await Promise.allSettled(stops)
        },
        onCleanup: async(id, context) => {
            // Resolve register if pending
            context.resolveRegister?.()

            const stops = [context.wdaStopForwarding?.(), context.screenStopForwarding?.()]
            context.wdaStopForwarding = undefined
            context.screenStopForwarding = undefined

            // Tell others the device is gone
            push.send([
                wireutil.global,
                wireutil.pack(DeviceAbsentMessage, { serial: id })
            ])
            await Promise.allSettled(stops)
        }
    }, {
        killTimeout: options.killTimeout,
        healthCheckConfig: {
            startupTimeoutMs: STARTUP_TIMEOUT_MS
        },
        resourcePool: portPool
    })

    // Handle device registration messages
    sub.on('message', new WireRouter()
        .on(DeviceRegisteredMessage, (channel, message: {serial: string}) => {
            const process = processManager.get(message.serial)
            process?.context?.resolveRegister?.()
        })
        .handler()
    )

    let statsTimer: NodeJS.Timeout
    const stats = (twice = true) => {
        const processStats = processManager.getStats()

        log.info(`Providing ${processStats.running.length} of ${processStats.total} iOS device(s); starting: [${
            processStats.starting.join(', ')
        }], waiting: [${
            processStats.waiting.join(', ')
        }]`)

        if (twice) {
            clearTimeout(statsTimer)
            statsTimer = setTimeout(stats, BASE_DELAY, false)
        }
    }

    // Helper for ignoring unwanted devices
    const filterDevice = (listener: DeviceHandler) => (
        (rawDevice: any, simulator: boolean) => {
            const udid = resolveUdid(rawDevice)
            if (!udid?.trim()) {
                log.warn(`Weird iOS device payload: ${JSON.stringify(rawDevice)}`)
                return false
            }
            if (options.filter && !options.filter(udid)) {
                log.info('Filtered out iOS device "%s"', udid)
                return false
            }
            return listener(udid, simulator)
        }
    )

    const removeDevice = async(udid: string) => {
        try {
            log.info('Removing device %s', udid)
            await processManager.remove(udid)
        }
        catch (err) {
            log.error('Error removing device process "%s": %s', udid, err)
        }
    }

    // Tell others we found a device
    const register = (udid: string) => new Promise<void>(
        async(resolve, reject) => {
            log.info('Registering device "%s"', udid)

            push.send([
                wireutil.global,
                wireutil.pack(DeviceIosIntroductionMessage, {
                    serial: udid,
                    status: DeviceStatus.PREPARING,
                    provider: ProviderIosMessage.create({
                        channel: solo,
                        name: options.name,
                        screenWsUrlPattern: options.screenWsUrlPattern
                    })
                })
            ])

            process.nextTick(() => { // after creating process context
                const managedProcess = processManager.get(udid)
                if (!managedProcess) return

                const timeout = setTimeout(() => reject('Register timeout'), BASE_DELAY)
                managedProcess.context.resolveRegister = () => {
                    clearTimeout(timeout)
                    delete managedProcess?.context?.resolveRegister
                    resolve()
                }
            })
        }
    )

    const startDeviceWork = async(udid: string, restart = false, reRegister = false) => {
        if (!processManager.has(udid)) return stats(false)

        const managedProcess = processManager.get(udid)
        if (!managedProcess) return

        if (restart || reRegister) {
            log.warn('Trying to %s device again, delay 10 sec [%s]', restart ? 'start' : 'register', udid)
            await new Promise(r => setTimeout(r, BASE_DELAY))
            if (processManager.get(udid) !== managedProcess) return
        }

        log.info('Starting work for device "%s"', udid)

        if (reRegister) {
            managedProcess.context.register = register(udid)
        }

        if (!restart) {
            try {
                // Wait for registration
                await managedProcess.context.register
                log.info('Device "%s" registered successfully', udid)
            }
            catch (err: any) {
                log.warn('Device "%s" registration failed, retrying: %s', udid, err?.message || err)
                return startDeviceWork(udid, false, true)
            }
        }

        // The device may have been detached and re-attached while we were waiting;
        // that newer attach owns the process now, so don't start a second worker for it.
        if (processManager.get(udid) !== managedProcess) {
            log.warn('Device "%s" was re-attached meanwhile, dropping stale start', udid)
            return
        }

        // Start the process (this will spawn and wait for ready)
        const started = await processManager.start(udid)

        if (!started) {
            if (processManager.get(udid) !== managedProcess) {
                return
            }
            log.error('Failed to start device process [%s]', udid)
            return startDeviceWork(udid, true, false)
        }

        stats()
    }

    const usbDetachGuard = createUsbDetachGuard((udid: string) => {
        missingUsbChecks.delete(udid)
        log.info(`Detached device ${udid}`)
        processManager.clearTimer(udid)
        removeDevice(udid)
    })

    const attachDevice = async(udid: string, isSimulator: boolean, getHosts?: () => string[]) => {
        const reconnected = usbDetachGuard.attached(udid)
        missingUsbChecks.delete(udid)

        // A real detach may already be stopping its old worker. Wait before
        // reusing its ports and registering this new USB attachment.
        await processManager.get(udid)?.removalPromise

        if (processManager.has(udid)) {
            if (reconnected) {
                log.info('Device "%s" reconnected after a brief USB interruption; keeping its worker', udid)
            }
            else {
                log.warn('Device has been connected twice. Skip.')
            }
            return
        }

        log.info('Connected device "%s" [%s]', udid, isSimulator ? 'simulator' : getHosts ? 'network' : 'physical')

        // Create device context with registration promise
        const deviceContext: DeviceContext = {
            udid, isSimulator, getHosts,

            // Register device immediately, before 'running' state
            register: register(udid)
        }

        // Create managed process
        const created = await processManager.create(udid, deviceContext, {
            initialState: 'waiting',
            resourceCount: 1
        })

        if (!created) {
            log.error('Failed to create process for device "%s"', udid)
            return
        }

        stats()
        startDeviceWork(udid)
    }

    const onAttach = filterDevice((udid, isSimulator) => attachDevice(udid, isSimulator))

    const onDetach = filterDevice(
        (udid: string, isSimulator: boolean) => {
            if (isSimulator) {
                processManager.clearTimer(udid)
                removeDevice(udid)
                return
            }
            if (processManager.get(udid)?.context.getHosts) {
                // Mercury reaches it over the network, whatever happens to its cable.
                return
            }
            log.info('Device "%s" detached from USB; waiting briefly for re-enumeration', udid)
            usbDetachGuard.detached(udid)
        }
    )

    const usbDetachWatchdog = () => {
        try {
            const connectedPhysicalDevices = new Set<string>()
            const connectedRawDevices = Object.entries(usbmux.devices || {})
            connectedRawDevices.forEach(([key, value]) => {
                const udid = resolveUdid(value) || resolveUdid(key)
                if (udid) {
                    connectedPhysicalDevices.add(udid)
                }
            })
            const processStats = processManager.getStats()
            const managedIds = _.uniq([
                ...processStats.running,
                ...processStats.starting,
                ...processStats.waiting
            ])

            managedIds.forEach((udid) => {
                const managedProcess = processManager.get(udid)

                if (!managedProcess || managedProcess.context.isSimulator || managedProcess.context.getHosts) {
                    return
                }

                if (connectedPhysicalDevices.has(udid)) {
                    missingUsbChecks.delete(udid)
                    return
                }

                const missingCount = (missingUsbChecks.get(udid) || 0) + 1
                missingUsbChecks.set(udid, missingCount)

                if (missingCount >= USB_MISSING_THRESHOLD) {
                    log.warn(
                        'Device "%s" missing from usbmux for %s checks. Forcing detach.',
                        udid,
                        missingCount
                    )
                    processManager.clearTimer(udid)
                    removeDevice(udid)
                    missingUsbChecks.delete(udid)
                }
            })

            for (const udid of missingUsbChecks.keys()) {
                if (!managedIds.includes(udid)) {
                    missingUsbChecks.delete(udid)
                }
            }
        }
        catch (err: any) {
            log.warn('USB watchdog failed: %s', err?.message || err)
        }
        finally {
            usbWatchdogTimer = setTimeout(usbDetachWatchdog, USB_WATCHDOG_INTERVAL_MS)
        }
    }

    const simObserver = new IOSSimObserver()
    if (options.allowSimulators) {
        simObserver.on('attached', udid => onAttach(udid, true))
        simObserver.on('detached', udid => onDetach(udid, true))
        simObserver.listen()
    }

    // TODO: add option.onlySimulators (default: false)
    const usbObserver = watchUsbmux({usbmux, onAttach, onDetach, log})

    // The serial filter lists USB devices; Apple TVs are chosen by their own option.
    const appleTvs = parseAppleTvs(options.appleTvs)
    const appleTvObserver = appleTvs.enabled ? watchAppleTvs({
        appleTvs,
        log,
        onAttach: ({udid, name, hosts}) => {
            const managedProcess = processManager.get(udid)
            if (managedProcess && !managedProcess.removalPromise) {
                return
            }
            log.info('Found Apple TV "%s" on the network', name)
            return attachDevice(udid, false, hosts)
        },
        onDetach: (udid: string) => {
            log.info('Apple TV "%s" left the network', udid)
            processManager.clearTimer(udid)
            return removeDevice(udid)
        }
    }) : null

    log.info('Listening for devices')
    if (ESP32_DISABLED) {
        log.info('ESP32 touch integration disabled by IOS_DISABLE_ESP32=%s', process.env.IOS_DISABLE_ESP32)
    }
    else {
        espObserver()
    }
    usbDetachWatchdog()

    const stopSpeaking = speakForWaitingDevices(processManager, push, options.heartbeatInterval)

    lifecycle.observe(async() => {
        // Clear timers
        stopSpeaking()
        clearTimeout(espTimer)
        clearTimeout(statsTimer)
        clearTimeout(usbWatchdogTimer)
        usbDetachGuard.stop()

        stats(false)
        usbObserver.stop()
        appleTvObserver?.stop()

        // Clean up processes first so onCleanup can still publish DeviceAbsent.
        await processManager.cleanup()

        ;[push, sub].forEach((sock) =>
            sock.close()
        )
    })
}
