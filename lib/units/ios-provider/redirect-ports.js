import * as usbmux from '@irdk/usbmux';
import logger from '../../util/logger.js';
const log = logger.createLogger('ios:redirect-ports');
export const RELAY_STOP_TIMEOUT_MS = 5000;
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
export function createRelayStopper(server, stopRelay, label, timeoutMs = RELAY_STOP_TIMEOUT_MS) {
    const sockets = new Set();
    server.on('connection', (socket) => {
        sockets.add(socket);
        socket.once('close', () => sockets.delete(socket));
    });
    let stopPromise;
    return () => {
        stopPromise ??= new Promise((resolve) => {
            const timer = setTimeout(() => {
                log.warn('%s did not close within %sms', label, timeoutMs);
                resolve();
            }, timeoutMs);
            timer.unref?.();
            server.once('close', () => {
                clearTimeout(timer);
                resolve();
            });
            try {
                stopRelay();
            }
            catch (err) {
                log.warn('Failed to stop %s: %s', label, err?.message || err);
            }
            sockets.forEach(socket => socket.destroy());
        });
        return stopPromise;
    };
}
/**
 * Open ports from an iOS device to a host.
 * Currently, works only for unix based systems.
 * Returns stop function.
 */
export async function openPort(devicePort, listenPort, udid, usbmuxPath) {
    usbmux.address.path = usbmuxPath;
    const relay = new usbmux.Relay(devicePort, listenPort, {
        udid: udid
    });
    const stop = createRelayStopper(relay._server, () => relay.stop(), `usbmux relay ${listenPort} -> device port ${devicePort} for ${udid}`);
    try {
        await new Promise((resolve, reject) => {
            relay.on('ready', (...args) => {
                relay.removeListener('error', reject);
                resolve(args);
            });
            relay.on('error', reject);
        });
    }
    catch (err) {
        // The relay already listens on listenPort; a retry would hit EADDRINUSE.
        await stop();
        throw err;
    }
    // After 'ready' the relay reports per-connection failures (WDA restarting,
    // device briefly gone during USB re-enumeration) as 'error' and has already
    // closed that connection. Without a listener the EventEmitter throws and the
    // whole provider, with every attached device, goes down.
    relay.on('error', (err) => {
        log.warn('usbmux relay %s -> device port %s for %s failed: %s', listenPort, devicePort, udid, err?.message || err);
    });
    return stop;
}
