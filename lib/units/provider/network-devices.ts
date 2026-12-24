import type {Socket} from 'node:net'
import {connectToAdb} from '../../util/adb-connection.js'
import type {ADBDevice} from './ADBObserver.js'

const ADDRESS = /^([a-z0-9_.-]+|\[[a-f0-9:.]+\])(?::([0-9]{1,5}))?$/i
const DEFAULT_ADB_PORT = 5555
const RETRY_MS = 15_000
// The ADB server gives up on an address that does not answer after about 10 seconds.
const COMMAND_TIMEOUT_MS = 20_000

interface Log {
    info: (...args: any[]) => void
    warn: (...args: any[]) => void
}

interface Command {
    host: string
    port: number
    command: string
    /** The device that the command is for, if it is not for the ADB server itself */
    serial?: string
    timeoutMs?: number
    signal?: AbortSignal
}

interface ConnectorOptions {
    serials: string[]
    host: string
    port: number
    getDevice: (serial: string) => ADBDevice | undefined
    log: Log
    retryMs?: number
}

/**
 * Turns "192.168.1.50, tv.local:5555" into the serials ADB lists these devices
 * under. ADB always shows the port, so a missing one is filled in.
 */
export const parseNetworkDevices = (value: string = ''): {serials: string[], invalid: string[]} => {
    const serials = new Set<string>()
    const invalid: string[] = []

    for (const entry of value.split(',').map(part => part.trim()).filter(Boolean)) {
        const [, address, port = String(DEFAULT_ADB_PORT)] = ADDRESS.exec(entry) || []
        if (address && Number(port) > 0 && Number(port) < 65536) {
            serials.add(`${address}:${Number(port)}`)
        }
        else {
            invalid.push(entry)
        }
    }

    return {serials: [...serials], invalid}
}

/**
 * Whether a serial belongs to a network device nobody asked for. Mercury's own remote
 * connect endpoints are listed as well when Appium runs on the ADB server's host, so
 * only the configured addresses count as devices.
 */
export const isUnwantedRemote = (
    serial: string, {allowRemote, serials}: {allowRemote?: boolean, serials: string[]}
): boolean => !allowRemote && serial.includes(':') && !serials.includes(serial)

/**
 * Sends one command on a connection of its own, like adb does. `host:connect` is answered only after ADB reached
 * the device or gave up, and a device that hangs answers nothing at all: on a shared connection a TV that is
 * switched off or one phone that hangs would hold up every other device.
 * @returns the answer, of a device its first line
 */
export const adbCommand = (
    {host, port, command, serial, timeoutMs = COMMAND_TIMEOUT_MS, signal}: Command
): Promise<string> =>
    new Promise((resolve, reject) => {
        const commands = serial ? [`host:transport:${serial}`, command] : [command]
        let socket: Socket | undefined
        let received: Buffer = Buffer.alloc(0)
        let finished = false

        const finish = (error: Error | null, text = '') => {
            if (finished) return

            finished = true
            clearTimeout(timer)
            signal?.removeEventListener('abort', giveUp)
            socket?.resetAndDestroy()
            if (error) {
                reject(error)
            }
            else {
                resolve(text)
            }
        }
        const giveUp = () => finish(signal!.reason)
        const timer = setTimeout(
            () => finish(new Error(`ADB did not answer "${command}" within ${timeoutMs} ms`)), timeoutMs
        )
        signal?.addEventListener('abort', giveUp)

        const sendNext = () => {
            const next = commands.shift()!
            socket!.write(Buffer.byteLength(next).toString(16).padStart(4, '0') + next)
        }

        const isOkay = () => received.toString('ascii', 0, 4) === 'OKAY'
        // A device sends its output as it is. The ADB server says first how long its text is.
        const output = () => received.toString('utf8', 4)

        const read = (chunk: Buffer) => {
            received = Buffer.concat([received, chunk])
            if (isOkay() && commands.length) {
                received = received.subarray(4)
                sendNext()
                return
            }
            if (isOkay() && serial) {
                if (output().includes('\n')) {
                    finish(null, output().split('\n')[0].trim())
                }
                return
            }
            if (received.length < 8) return

            const length = parseInt(received.toString('ascii', 4, 8), 16)
            if (received.length < 8 + length) return

            const text = received.toString('utf8', 8, 8 + length).trim()
            finish(isOkay() ? null : new Error(text), text)
        }
        const close = () => {
            const isDone = serial && !commands.length && isOkay()
            finish(isDone ? null : new Error(`ADB closed the connection during "${command}"`), output().trim())
        }

        connectToAdb({host, port}).then((connected: Socket) => {
            if (finished) {
                connected.destroy()
                return
            }

            socket = connected
            socket.on('data', read)
            socket.once('error', finish)
            socket.once('close', close)
            sendNext()
        }, finish)
    })

/**
 * Keeps the configured network devices connected to the ADB server: connects the
 * ones it does not list, and reconnects one that stays offline. Failures are
 * logged when they change, so a TV that is off overnight does not fill the logs.
 * @returns stops the connector
 */
export const keepNetworkDevicesConnected = (
    {serials, host, port, getDevice, log, retryMs = RETRY_MS}: ConnectorOptions
): () => void => {
    const failures = new Map<string, string>()
    const offline = new Set<string>()
    let timer: NodeJS.Timeout | undefined
    let stopped = false

    const connect = async(serial: string) => {
        let problem = ''
        try {
            const answer = await adbCommand({host, port, command: `host:connect:${serial}`})
            // ADB reports a refused or unreachable address as a normal answer.
            problem = /^(already )?connected to /i.test(answer) ? '' : answer
        }
        catch (error: any) {
            problem = error?.message || String(error)
        }

        if (stopped) return

        if (!problem) {
            failures.delete(serial)
            log.info('Connected to network device "%s"', serial)
        }
        else if (failures.get(serial) !== problem) {
            failures.set(serial, problem)
            log.warn('Cannot connect to network device "%s", trying again every %s seconds: %s',
                serial, retryMs / 1000, problem)
        }
    }

    const check = async(serial: string) => {
        const device = getDevice(serial)
        if (!device) {
            offline.delete(serial)
            await connect(serial)
            return
        }

        failures.delete(serial)
        if (device.type !== 'offline') {
            offline.delete(serial)
        }
        // ADB retries a dropped connection by itself first; step in when it is still offline a round later.
        else if (offline.delete(serial)) {
            await device.reconnect()
        }
        else {
            offline.add(serial)
        }
    }

    const run = async() => {
        await Promise.all(serials.map(check))
        if (!stopped) {
            timer = setTimeout(run, retryMs)
        }
    }

    if (serials.length > 0) {
        void run()
    }

    return () => {
        stopped = true
        clearTimeout(timer)
    }
}
