import logger from '../../util/logger.js'
import wireutil from '../../wire/util.js'
import {WireRouter} from '../../wire/router.js'
import lifecycle from '../../util/lifecycle.js'
import srv from '../../util/srv.js'
import * as zmqutil from '../../util/zmqutil.js'
import {ChildProcess} from 'node:child_process'
import ADBObserver, {ADBDevice} from './ADBObserver.js'
import {isUnwantedRemote, keepNetworkDevicesConnected, parseNetworkDevices} from './network-devices.js'
import {
    DeviceRegisteredMessage,
    DeviceAbsentMessage,
    DeviceLogMessage,
    DeviceIntroductionMessage,
    ProviderMessage,
    DeviceStatus,
    DeviceStatusMessage
} from '../../wire/wire.js'
import {ProcessManager, ResourcePool} from '../../util/ProcessManager.js'
import {parseTvs, watchTvs} from './tvs.js'
import {speakForWaitingDevices} from './waiting-devices.js'

// Device-specific context for process management
interface DeviceContext {
    device: ADBDevice
    resolveRegister?: () => void
    register: Promise<void>

    /** The attempt to get a worker for the device that goes on; the ones before it are over */
    attempt?: symbol
}

type DeviceHandler = (device: ADBDevice, oldType?: ADBDevice['type']) => any | Promise<any>

export interface Options {
    name: string
    adbHost: string
    adbPort: number
    ports: number[]
    allowRemote: boolean
    /** Comma-separated host[:port] addresses of devices to reach over the network */
    networkDevices?: string
    killTimeout: number
    heartbeatInterval: number
    deviceType: string
    endpoints: {
        push: string[]
        sub: string[]
    }
    filter: (serial: string) => boolean
    fork: (serial: string, ports: number[]) => ChildProcess
    /** LG and Roku TVs, as comma-separated addresses, each with "=" and its developer secret after it */
    tvs?: {
        settings: {webos?: string, roku?: string}
        dataDir: string
        ports?: object
        fork: Parameters<typeof watchTvs>[0]['fork']
    }
}

export default async (options: Options): Promise<void> => {
    const log = logger.createLogger('provider')

    // Startup timeout for device process
    const STARTUP_TIMEOUT_MS = 10 * 60 * 1000
    const BASE_DELAY = 10_000
    const RESOURCE_ALLOCATION_COUNT = 2

    // Check whether the ipv4 address contains a port indication
    if (options.adbHost.includes(':')) {
        log.error('Please specify adbHost without port')
        lifecycle.fatal()
    }

    const networkDevices = parseNetworkDevices(options.networkDevices)
    for (const address of networkDevices.invalid) {
        log.error('Ignoring network device "%s": expected an address like 192.168.1.50 or 192.168.1.50:5555', address)
    }

    const solo = wireutil.makePrivateChannel()

    // To make sure that we always bind the same type of service to the same
    // port, we must ensure that we allocate ports in fixed groups.
    options.ports = options.ports.slice(0, options.ports.length - options.ports.length % RESOURCE_ALLOCATION_COUNT)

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
    const portPool = new ResourcePool<number>(options.ports)

    const processManager = new ProcessManager<DeviceContext, number>({
        spawn: (id, context, resources) => {
            log.info('Spawning device process "%s" with ports [%s]', id, resources.join(', '))
            return options.fork(id, resources)
        },
        onReady: (id) => {
            log.info('Device process "%s" is ready', id)
        },
        onError: async(id, context, error) => {
            if (error.name === 'ExitError') {
                // Without its phone a worker cannot go on. ADB knows already whether somebody has unplugged it,
                // and the listeners below then take the worker away.
                await tracker.refresh()
                if (tracker.getDevice(id)?.type !== 'device') {
                    log.warn('The worker of "%s" has ended because the device is not connected any more', id)
                    return
                }
            }
            log.error('Device process "%s" error: %s', id, error.message)
            push.send([wireutil.global, wireutil.pack(DeviceLogMessage, {
                serial: id, timestamp: Date.now() / 1000, pid: process.pid,
                priority: error.name === 'ExitError' ? 7 : 6,
                tag: 'provider', identifier: id, message: 'Device worker failed: ' + error.message
            })])
            // The next worker starts without the session of this one, and Mercury may have forgotten the device.
            if (error.name === 'ExitError') {
                register(context.device)
            }
        },
        onCleanup: (id, context) => {
            // Resolve register if pending
            context.resolveRegister?.()

            // Tell others the device is gone
            push.send([
                wireutil.global,
                wireutil.pack(DeviceAbsentMessage, { serial: id })
            ])
        }
    }, {
        killTimeout: options.killTimeout,
        healthCheckConfig: {
            startupTimeoutMs: STARTUP_TIMEOUT_MS
        },
        resourcePool: portPool
    })

    const {tvs: tvList, invalid: invalidTvs} = parseTvs(options.tvs?.settings || {})
    for (const address of invalidTvs) {
        log.error('Ignoring TV "%s": expected an address without a port, like 192.168.1.60 or 192.168.1.60=password', address)
    }
    const tvs = options.tvs && tvList.length > 0 ? watchTvs({
        tvs: tvList,
        dataDir: options.tvs.dataDir,
        name: options.name,
        solo,
        push,
        portPool,
        fork: options.tvs.fork,
        ports: options.tvs.ports,
        killTimeout: options.killTimeout,
        log: logger.createLogger('provider:tvs')
    }) : null

    // Handle device registration messages
    sub.on('message', new WireRouter()
        .on(DeviceRegisteredMessage, (channel, message: {serial: string}) => {
            tvs?.onRegistered(message.serial)
            const process = processManager.get(message.serial)
            process?.context?.resolveRegister?.()
        })
        .handler()
    )

    let statsTimer: NodeJS.Timeout
    const stats = (twice = true) => {
        const processStats = processManager.getStats()

        log.info(`Providing ${processStats.running.length} of ${processStats.total} device(s); starting: [${
            processStats.starting.join(', ')
        }], waiting: [${
            processStats.waiting.join(', ')
        }]`)
        log.info(`Providing all ${processStats.total} of ${tracker.count} device(s)`)

        if (twice) {
            clearTimeout(statsTimer)
            statsTimer = setTimeout(stats, BASE_DELAY, false)
        }
    }

    // Helper for ignoring unwanted devices
    const filterDevice = (listener: DeviceHandler) => (
        (device: ADBDevice, oldType?: ADBDevice['type']) => {
            if (device.serial === '????????????' || !device.serial?.trim()) {
                log.warn('ADB lists a weird device: "%s"', device.serial)
                return false
            }
            if (isUnwantedRemote(device.serial, {allowRemote: options.allowRemote, serials: networkDevices.serials})) {
                log.info('Filtered out remote device "%s"; to use it, add its address to MERCURY_ADB_NETWORK_DEVICES', device.serial)
                return false
            }
            if (options.filter && !options.filter(device.serial)) {
                log.info('Filtered out device "%s"', device.serial)
                return false
            }
            return listener(device, oldType)
        }
    )

    const removeDevice = async(device: ADBDevice) => {
        try {
            log.info('Removing device %s', device.serial)
            await processManager.remove(device.serial)
        }
        catch (err) {
            log.error('Error removing device process "%s": %s', device.serial, err)
        }
    }

    // Tell others we found a device
    const register = (device: ADBDevice) => {
        const registered = new Promise<void>((resolve, reject) => {
            push.send([
                wireutil.global,
                wireutil.pack(DeviceIntroductionMessage, {
                    serial: device.serial,
                    status: wireutil.toDeviceStatus(device.type) || 1,
                    provider: ProviderMessage.create({
                        channel: solo,
                        name: options.name
                    }),
                    deviceType: options.deviceType
                })
            ])

            log.info('Registering device "%s"', device.serial)

            process.nextTick(() => { // after creating process context
                const managedProcess = processManager.get(device.serial)
                if (!managedProcess) return

                const timeout = setTimeout(() => reject('Register timeout'), BASE_DELAY)
                managedProcess.context.resolveRegister = () => {
                    clearTimeout(timeout)
                    delete managedProcess?.context?.resolveRegister
                    resolve()
                }
            })
        })
        // Nobody waits for the registration of a device that changes meanwhile and is registered again.
        registered.catch(() => {})
        return registered
    }

    const tellStatus = (device: ADBDevice) => push.send([
        wireutil.global,
        wireutil.pack(DeviceStatusMessage, {
            serial: device.serial,
            status: wireutil.toDeviceStatus(device.type) || DeviceStatus.OFFLINE
        })
    ])

    const startDeviceWork = async(device: ADBDevice) => {
        const managedProcess = processManager.get(device.serial)
        if (!managedProcess) return stats(false)

        // Without its device a worker would only fail. A device that comes back gets an attempt of its own.
        const attempt = managedProcess.context.attempt = Symbol(device.serial)
        const isOver = () => device.type !== 'device' || managedProcess.context.attempt !== attempt ||
            processManager.get(device.serial) !== managedProcess
        const pause = (what: string) => {
            log.warn('Trying to %s device again, delay 10 sec [%s]', what, device.serial)
            return new Promise(r => setTimeout(r, BASE_DELAY))
        }

        log.info('Starting work for device "%s"', device.serial)

        for (let isRegistered = false; !isRegistered && !isOver();) {
            try {
                await managedProcess.context.register
                log.info('Device "%s" registered successfully', device.serial)
                isRegistered = true
            }
            catch (err: any) {
                log.warn('Device "%s" registration failed, retrying: %s', device.serial, err?.message || err)
                await pause('register')
                if (!isOver()) {
                    managedProcess.context.register = register(device)
                }
            }
        }

        while (!isOver()) {
            // Start the process (this will spawn and wait for ready)
            if (await processManager.start(device.serial)) {
                stats()
                tellStatus(device)
                return
            }
            if (!isOver()) {
                log.error('Failed to start device process [%s]', device.serial)
                await pause('start')
            }
        }
    }

    // Its last worker may have left the device as ready. Without a new registration, pages would talk to the next one
    // before it listens.
    const startDeviceWorkAgain = (device: ADBDevice) => {
        const managedProcess = processManager.get(device.serial)
        if (managedProcess && !managedProcess.removalPromise) {
            managedProcess.context.register = register(device)
            startDeviceWork(device)
        }
    }

    // Track and manage devices
    const tracker = new ADBObserver({
        intervalMs: 3000,
        port: options.adbPort,
        host: options.adbHost
    })

    // TODO: add ADBObserver.enableHealthCheck(serial) to check only filtered devices
    tracker.on('healthcheck', async(stats) => {
        log.info('Healthcheck [OK: %s, BAD: %s]', stats.ok, stats.bad)

        // Check for stuck workers
        const stuckProcesses = processManager.checkHealth()

        // Stop and restart stuck workers
        for (const serial of stuckProcesses) {
            log.error('Restarting stuck worker "%s"', serial)

            try {
                await processManager.stop(serial)
                const device = tracker.getDevice(serial)
                // Not if it was away meanwhile: that has started a new worker already.
                if (device?.type === 'device' && !processManager.isActive(serial)) {
                    startDeviceWorkAgain(device)
                }
            }
            catch (err) {
                log.error('Error restarting stuck worker "%s": %s', serial, err)
            }
        }
    })

    log.info('Tracking devices')

    tracker.on('connect', filterDevice(async(device) => {
        // A device that comes back within seconds finds its old worker still stopping.
        const stopping = processManager.get(device.serial)?.removalPromise
        if (stopping) {
            await stopping.catch(() => {})
            if (tracker.getDevice(device.serial) !== device) return
        }

        if (processManager.has(device.serial)) {
            log.warn('Device has been connected twice. Skip.')
            return
        }

        log.info('Connected device "%s" [%s]', device.serial, device.type)

        // Create device context with registration promise
        const deviceContext: DeviceContext = {
            device,
            register: register(device) // Register device immediately, before 'running' state
        }

        // Create managed process
        const created = await processManager.create(device.serial, deviceContext, {
            initialState: 'waiting',
            resourceCount: RESOURCE_ALLOCATION_COUNT // Allocate 2 ports per device
        })

        if (!created) {
            log.error('Failed to create process for device "%s"', device.serial)
            return
        }

        stats()

        if (device.type === 'device') {
            startDeviceWork(device)
            return
        }

        // TODO: add options.unavailableTimeToReconnect (default: 30sec)
        // Try to reconnect device if it is not available for more than 30 seconds
        if (device.serial.includes(':')) {
            const timer = setTimeout(serial => {
                const device = tracker.getDevice(serial)
                if (device && !['device', 'emulator'].includes(device?.type)) {
                    device.reconnect()
                }
            }, 30_000, device.serial)

            processManager.setTimer(device.serial, timer)
        }
    }))

    tracker.on('update', filterDevice(async(device, oldType) => {
        log.info('Device "%s" is now "%s" (was "%s")', device.serial, device.type, oldType)

        if (!['device', 'emulator'].includes(device.type)) {
            // Device went offline - stop worker but keep it in waiting state
            log.info('Device "%s" went offline [%s]', device.serial, device.type)

            if (processManager.isActive(device.serial)) {
                try {
                    await processManager.stop(device.serial)
                }
                catch (err) {
                    log.error('Error stopping device worker "%s": %s', device.serial, err)
                }
            }
            else if (processManager.has(device.serial)) {
                // A new phone is offline first, and then asks its user for permission.
                tellStatus(device)
            }
            return
        }

        const managedProcess = processManager.get(device.serial)
        if (device.type === 'device' && managedProcess && managedProcess.state !== 'running') {
            // Immediately cancel device unreachable timeout
            processManager.clearTimer(device.serial)
            startDeviceWorkAgain(device)
        }
    }))

    tracker.on('stuck', async(device, health) => {
        log.warn(
            'Device %s is stuck [attempts: %s, first_healthcheck: %s, last_healthcheck: %s]',
            device.serial,
            health.attempts,
            new Date(health.firstFailureTime).toISOString(),
            new Date(health.lastAttemptTime).toISOString()
        )

        if (!processManager.has(device.serial)) {
            log.warn('Device is stuck, but process is not running')
            return
        }

        removeDevice(device)
    })

    tracker.on('disconnect', filterDevice(async(device) => {
        log.info('Device is disconnected "%s" [%s]', device.serial, device.type)

        if (!processManager.has(device.serial)) {
            log.warn(
                'Device is disconnected, but process is not running %s',
                device.isStuck ? '[Device got stuck earlier]' : ''
            )
            return
        }

        if (!device.isStuck) {
            removeDevice(device)
        }
    }))

    tracker.on('error', err => {
        log.error('ADBObserver error: %s', err?.message)
    })

    tracker.start()

    const stopNetworkDevices = keepNetworkDevicesConnected({
        serials: networkDevices.serials,
        host: options.adbHost,
        port: options.adbPort,
        getDevice: serial => tracker.getDevice(serial),
        log
    })

    const stopSpeaking = speakForWaitingDevices(processManager, push, options.heartbeatInterval)

    lifecycle.observe(async() => {
        // Clear timers
        clearTimeout(statsTimer)
        stopSpeaking()
        stopNetworkDevices()

        stats(false)
        tracker.destroy()

        // Before the sockets close, so that the farm still hears that the devices are gone.
        await Promise.all([tvs?.stop(), processManager.cleanup()])
        await Promise.all([push.close(), sub.close()])
    })
}
