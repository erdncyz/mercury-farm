import EventEmitter from 'events'
import {adbCommand} from './network-devices.js'

type ADBDeviceType = 'unknown' | 'bootloader' | 'device' | 'recovery' | 'sideload' | 'offline' | 'unauthorized' // https://android.googlesource.com/platform/system/core/+/android-4.4_r1/adb/adb.c#394

interface ADBDevice {
    serial: string
    type: ADBDeviceType

    /** It did not answer for a while, and its worker was taken away */
    isStuck: boolean
    reconnect: () => Promise<boolean>
}

interface ADBDeviceEntry {
    serial: string
    state: ADBDevice['type']
}

type PrevADBDeviceType = ADBDevice['type']

interface DeviceHealthCheck {
    attempts: number
    timeout: number
    firstFailureTime: number
    lastAttemptTime: number
}

interface ADBEvents {
    connect: [ADBDevice]
    update: [ADBDevice, PrevADBDeviceType]
    disconnect: [ADBDevice]
    stuck: [ADBDevice, DeviceHealthCheck]
    healthcheck: [{ ok: number, bad: number }]
    error: [Error]
}

const isOnline = (type: string) => ['device', 'emulator'].includes(type)

class ADBObserver extends EventEmitter<ADBEvents> {
    static instance: ADBObserver | null = null

    private readonly intervalMs: number = 1000 // Default 1 second polling
    private readonly healthCheckIntervalMs: number = 30000 // Default 30 sec health check
    private readonly maxHealthCheckAttempts: number = 3

    private readonly host: string = 'localhost'
    private readonly port: number = 5037

    private devices: Map<string, ADBDevice> = new Map()
    private deviceHealthAttempts: Map<string, DeviceHealthCheck> = new Map()

    private pollTimeout: NodeJS.Timeout | null = null
    private healthCheckTimeout: NodeJS.Timeout | null = null

    private readonly requestTimeoutMs: number = 5000 // 5 second timeout per request
    private readonly ending = new AbortController()

    private shouldContinuePolling: boolean = false
    private polling: Promise<void> | null = null
    private isDestroyed: boolean = false

    constructor(options?: {intervalMs?: number; healthCheckIntervalMs?: number; host?: string; port?: number}) {
        if (ADBObserver.instance) {
            return ADBObserver.instance
        }

        super()
        this.intervalMs = options?.intervalMs || this.intervalMs
        this.healthCheckIntervalMs = options?.healthCheckIntervalMs || this.healthCheckIntervalMs
        this.host = options?.host || this.host
        this.port = options?.port || this.port

        ADBObserver.instance = this
    }

    get count() {
        return this.devices.size
    }

    /**
     * Start monitoring ADB devices
     */
    start(): void {
        if (this.shouldContinuePolling || this.isDestroyed) {
            return
        }

        this.shouldContinuePolling = true

        // Initial poll
        this.refresh()

        this.scheduleNextPoll()
        this.scheduleNextHealthCheck()
    }

    /**
     * Stop monitoring ADB devices
     */
    stop(): void {
        this.shouldContinuePolling = false
        if (this.pollTimeout) {
            clearTimeout(this.pollTimeout)
            this.pollTimeout = null
        }
        if (this.healthCheckTimeout) {
            clearTimeout(this.healthCheckTimeout)
            this.healthCheckTimeout = null
        }
        ADBObserver.instance = null
    }

    destroy(): void {
        this.isDestroyed = true
        this.stop()
        this.ending.abort(new Error('The observer was stopped'))
        this.devices.clear()
        this.deviceHealthAttempts.clear()
        this.removeAllListeners()
    }

    getDevices(): ADBDevice[] {
        return Array.from(this.devices.values())
    }


    getDevice(serial: string): ADBDevice | undefined {
        return this.devices.get(serial)
    }

    /**
     * Destroying the observer fails the request in flight. Nobody listens by then, and
     * an error event without a listener would be thrown.
     */
    private emitError(error: Error): void {
        if (!this.isDestroyed) {
            this.emit('error', error)
        }
    }

    /**
     * Poll ADB devices now instead of at the next turn. The events for changes are out when it ends.
     */
    refresh(): Promise<void> {
        return this.polling ??= this.pollDevices().finally(() => {
            this.polling = null
        })
    }

    /**
     * Poll ADB devices and emit events for changes
     */
    private async pollDevices(): Promise<void> {
        if (this.isDestroyed) {
            return
        }

        try {
            const currentDevices = await this.getADBDevices()
            const currentSerials = new Set(currentDevices.map(d => d.serial))
            const previousSerials = new Set(this.devices.keys())

            for (const deviceEntry of currentDevices) {
                const existingDevice = this.devices.get(deviceEntry.serial)

                if (!existingDevice) {
                    // New device connected
                    const device = this.createDevice(deviceEntry)
                    this.devices.set(deviceEntry.serial, device)
                    this.emit('connect', device)
                }
                else if (existingDevice.type !== deviceEntry.state) {
                    // Device state changed (update event)
                    const oldType = existingDevice.type
                    existingDevice.type = deviceEntry.state as ADBDevice['type']
                    this.emit('update', existingDevice, oldType)
                }
            }

            // Find disconnected devices (disconnect events)
            for (const serial of previousSerials) {
                if (!currentSerials.has(serial)) {
                    const device = this.devices.get(serial)!
                    this.devices.delete(serial)
                    this.deviceHealthAttempts.delete(serial) // Clean up health check tracking
                    this.emit('disconnect', device)
                }
            }
        }
        catch (error: any) {
            this.emitError(error)
        }
    }

    /**
     * Schedule the next polling cycle
     */
    private scheduleNextPoll(): void {
        if (!this.shouldContinuePolling || this.isDestroyed) {
            return
        }

        this.pollTimeout = setTimeout(async() => {
            await this.refresh()

            if (this.shouldContinuePolling && !this.isDestroyed) {
                this.scheduleNextPoll()
            }
        }, this.intervalMs)
    }

    /**
     * Schedule the next health check cycle
     */
    private scheduleNextHealthCheck(): void {
        if (this.isDestroyed) {
            return
        }

        this.healthCheckTimeout = setTimeout(async() => {
            await this.performHealthChecks()

            if (!this.isDestroyed) {
                this.scheduleNextHealthCheck()
            }
        }, this.healthCheckIntervalMs)
    }

    /**
     * Ask all tracked devices whether they answer. One that hangs holds up nothing but its own answer.
     */
    private async performHealthChecks(): Promise<void> {
        if (this.isDestroyed || this.devices.size === 0) {
            return
        }

        const devices = this.getDevices().filter(({type}) => isOnline(type))
        const answers = await Promise.all(devices.map(device => this.checkDeviceHealth(device)))

        if (!this.isDestroyed) {
            const ok = answers.filter(Boolean).length
            this.emit('healthcheck', {ok, bad: answers.length - ok})
        }
    }

    private async checkDeviceHealth(device: ADBDevice): Promise<boolean> {
        const {serial} = device
        const now = Date.now()

        try {
            // Use shell command to check if device is responsive
            // This is more reliable than get-state
            await this.sendADBCommand('shell:getprop ro.build.version.sdk', serial)
        }
        catch (error: any) {
            void this.handleDeviceHealthCheckFailure(device, now, error)
            return false
        }

        // Device responded successfully - reset failure tracking
        this.deviceHealthAttempts.delete(serial)
        if (device.isStuck) {
            this.forgetDevice(device)
        }
        return true
    }

    /**
     * The provider removed the worker when the device got stuck. The next poll reports a forgotten
     * device as connected again, which starts a new one.
     */
    private forgetDevice(device: ADBDevice): void {
        if (this.devices.get(device.serial) === device) {
            this.devices.delete(device.serial)
        }
    }

    /**
     * Handle health check failure with backoff and reconnection attempts
     */
    private async handleDeviceHealthCheckFailure(device: ADBDevice, now: number, error: Error): Promise<void> {
        const {serial} = device
        // Unplugged meanwhile, or without a worker already
        if (this.devices.get(serial) !== device || device.isStuck) {
            return
        }

        console.log(`ADBObserver Healthcheck error of ${serial}: ${error?.message || error}`)
        const attemptInfo = this.deviceHealthAttempts.get(serial)

        if (!attemptInfo) {
            // First failure - initialize tracking
            this.deviceHealthAttempts.set(serial, {
                attempts: 1,
                timeout: this.requestTimeoutMs,
                firstFailureTime: now,
                lastAttemptTime: now
            })
            return
        }

        attemptInfo.attempts++
        attemptInfo.lastAttemptTime = now

        if (attemptInfo.attempts >= this.maxHealthCheckAttempts) {
            device.isStuck = true
            this.emit('stuck', device, attemptInfo)

            // Reset tracking for potential future recovery
            this.deviceHealthAttempts.delete(serial)

            // Attempt reconnection (for network devices)
            if (await device.reconnect()) {
                this.forgetDevice(device)
            }
        }
    }

    private async getADBDevices(): Promise<ADBDeviceEntry[]> {
        try {
            const response = await this.sendADBCommand('host:devices')
            return this.parseADBDevicesOutput(response)
        }
        catch (error) {
            throw new Error(`Failed to get ADB devices from ${this.host}:${this.port}: ${error}`)
        }
    }

    /**
     * Send a command to the ADB server, or to the device with this serial
     */
    private sendADBCommand(command: string, serial?: string): Promise<string> {
        return adbCommand({
            host: this.host, port: this.port, command, serial, timeoutMs: this.requestTimeoutMs, signal: this.ending.signal
        })
    }

    /**
     * Parse the output of 'adb devices' command from ADB protocol response
     */
    private parseADBDevicesOutput(output: string): ADBDeviceEntry[] {
        const lines = output.trim().split('\n')
        const devices: ADBDeviceEntry[] = []

        // Parse each line directly (no header line in protocol response)
        for (const line of lines) {
            const trimmedLine = line.trim()
            if (!trimmedLine) {
                continue
            }

            const parts = trimmedLine.split(/\s+/)
            if (parts.length >= 2) {
                const serial = parts[0]
                const state = parts[1] as ADBDevice['type']
                devices.push({serial, state})
            }
        }

        return devices
    }

    /**
     * Create a device object from ADB device entry
     */
    private createDevice(deviceEntry: ADBDeviceEntry): ADBDevice {
        const device: ADBDevice = {
            serial: deviceEntry.serial,
            type: deviceEntry.state,
            isStuck: false,
            reconnect: async(): Promise<boolean> => {
                try {
                    // Try to reconnect the device using ADB protocol (for network devices)
                    // For USB devices, this might not be applicable
                    if (device.serial.includes(':') && !this.isDestroyed) {
                        const {host, port} = this
                        if (this.devices.has(device.serial)) {
                            try {
                                await adbCommand({host, port, command: `host:disconnect:${device.serial}`})
                            }
                            catch {
                                // Ignore disconnect errors
                            }
                        }

                        await adbCommand({host, port, command: `host:connect:${device.serial}`})
                        await new Promise(resolve => setTimeout(resolve, 1000))

                        const devices = await this.getADBDevices()
                        const reconnectedDevice = devices.find(d =>
                            d.serial === device.serial
                        )

                        if (reconnectedDevice && isOnline(reconnectedDevice.state)) {
                            // The next poll sees the new state and emits the update that starts the worker.
                            return true
                        }
                    }

                    return false
                }
                catch {
                    return false
                }
            }
        }

        return device
    }
}

export default ADBObserver
export {ADBObserver, ADBDevice, ADBDeviceType}
