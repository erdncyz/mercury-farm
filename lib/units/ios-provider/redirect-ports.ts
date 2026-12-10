import * as usbmux from '@irdk/usbmux'
import type net from 'node:net'
import logger from '../../util/logger.js'

const log = logger.createLogger('ios:redirect-ports')

export const RELAY_STOP_TIMEOUT_MS = 5000

/**
 * Returns an idempotent stop function that always settles: it closes the
 * server, destroys every accepted client socket and gives up after timeoutMs.
 *
 * The usbmux relay never reads a client socket whose device tunnel failed or
 * is still pending, so a client that disconnects leaves that socket open
 * forever with unread data. server.close() then never emits 'close', and a
 * provider awaiting it never restarts the crashed device worker, which keeps
 * the device in PREPARING.
 */
export function createRelayStopper(
    server: net.Server,
    stopRelay: () => void,
    label: string,
    timeoutMs = RELAY_STOP_TIMEOUT_MS
): () => Promise<void> {
    const sockets = new Set<net.Socket>()
    server.on('connection', (socket: net.Socket) => {
        sockets.add(socket)
        socket.once('close', () => sockets.delete(socket))
    })

    let stopPromise: Promise<void> | undefined
    return () => {
        stopPromise ??= new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
                log.warn('%s did not close within %sms', label, timeoutMs)
                resolve()
            }, timeoutMs)
            timer.unref?.()

            server.once('close', () => {
                clearTimeout(timer)
                resolve()
            })
            try {
                stopRelay()
            }
            catch (err: any) {
                log.warn('Failed to stop %s: %s', label, err?.message || err)
            }
            sockets.forEach(socket => socket.destroy())
        })
        return stopPromise
    }
}

/**
 * Open ports from an iOS device to a host.
 * Currently, works only for unix based systems.
 * Returns stop function.
 */
export async function openPort(
    devicePort: number,
    listenPort: number,
    udid: string,
    usbmuxPath: string
): Promise<() => Promise<void>> {
    usbmux.address.path = usbmuxPath
    const relay = new usbmux.Relay(devicePort, listenPort, {
        udid: udid
    })
    const stop = createRelayStopper(
        (relay as any)._server,
        () => relay.stop(),
        `usbmux relay ${listenPort} -> device port ${devicePort} for ${udid}`
    )

    try {
        await new Promise<unknown>((resolve, reject) => {
            relay.on('ready', (...args: unknown[]) => {
                relay.removeListener('error', reject)
                resolve(args)
            })
            relay.on('error', reject)
        })
    }
    catch (err) {
        // The relay already listens on listenPort; a retry would hit EADDRINUSE.
        await stop()
        throw err
    }

    // After 'ready' the relay reports per-connection failures (WDA restarting,
    // device briefly gone during USB re-enumeration) as 'error' and has already
    // closed that connection. Without a listener the EventEmitter throws and the
    // whole provider, with every attached device, goes down.
    relay.on('error', (err: any) => {
        log.warn('usbmux relay %s -> device port %s for %s failed: %s', listenPort, devicePort, udid, err?.message || err)
    })

    return stop
}
