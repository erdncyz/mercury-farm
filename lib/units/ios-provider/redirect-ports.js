import * as usbmux from '@irdk/usbmux';
import net from 'node:net';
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
const describeError = (err) => err?.message || err?.code || String(err);
/**
 * Connects to the first of several addresses of one device. The next address
 * is tried when one fails, or alongside one that has not answered for a second.
 * If the address in `provenHost` refuses, that is the answer: the device is
 * there, its server is not. Another address could only lead elsewhere.
 */
export const connectFirst = (hosts, port, { provenHost, nextAfterMs = 1000, timeoutMs = 8000 } = {}) => new Promise((resolve, reject) => {
    const queue = [...hosts];
    const pending = new Set();
    let nextTimer;
    let settled = false;
    let lastError = new Error('its address is not known yet');
    const settle = (finish, winner) => {
        if (settled) {
            return;
        }
        settled = true;
        clearTimeout(nextTimer);
        clearTimeout(deadline);
        pending.forEach(socket => socket !== winner && socket.destroy());
        finish();
    };
    const tryNext = () => {
        clearTimeout(nextTimer);
        const host = queue.shift();
        if (settled || host === undefined) {
            if (!pending.size) {
                settle(() => reject(lastError));
            }
            return;
        }
        const socket = net.connect({ host, port, autoSelectFamilyAttemptTimeout: nextAfterMs });
        pending.add(socket);
        // Stays attached: an address that lost the race may still fail later.
        socket.on('error', (err) => {
            pending.delete(socket);
            lastError = err;
            if (err.code === 'ECONNREFUSED' && host === provenHost) {
                settle(() => reject(err));
                return;
            }
            tryNext();
        });
        socket.once('connect', () => settle(() => resolve({ socket, host }), socket));
        nextTimer = setTimeout(tryNext, nextAfterMs);
    };
    const deadline = setTimeout(() => settle(() => reject(new Error(`no answer within ${timeoutMs}ms`))), timeoutMs);
    tryNext();
});
/**
 * Opens a port of a device that is only on the network (Apple TV), like
 * openPort does for one behind usbmuxd. `getHosts` is asked for every
 * connection, because the addresses change while the worker runs.
 * Returns stop function.
 */
export async function openNetworkPort(devicePort, listenPort, udid, getHosts) {
    let lastHost;
    // The worker asks every second while WebDriverAgent starts; one line per problem is enough.
    const reported = new Set();
    const relay = async (client) => {
        client.setNoDelay(true);
        client.on('error', () => client.destroy());
        try {
            const hosts = getHosts();
            const { socket: device, host } = await connectFirst(
            // The address that worked last answers fastest, while it is still valid.
            hosts.slice().sort((a, b) => Number(b === lastHost) - Number(a === lastHost)), devicePort, { provenHost: lastHost });
            reported.clear();
            if (host !== lastHost) {
                lastHost = host;
                log.info('Reaching port %s of %s at %s', devicePort, udid, host);
            }
            device.setNoDelay(true);
            device.setKeepAlive(true, 10000);
            device.on('error', () => client.destroy());
            // The end of a long answer may still be on its way to the client.
            device.on('close', () => client.end());
            if (client.destroyed) {
                device.destroy();
                return;
            }
            client.on('close', () => device.destroy());
            client.pipe(device).pipe(client);
        }
        catch (err) {
            client.destroy();
            const hint = err?.code === 'EHOSTUNREACH' ?
                ' (if the device is on, check System Settings > Privacy & Security > Local Network)' : '';
            const problem = describeError(err) + hint;
            if (!reported.has(problem)) {
                reported.add(problem);
                log.warn('Network relay %s -> device port %s for %s failed: %s', listenPort, devicePort, udid, problem);
            }
        }
    };
    const server = net.createServer(relay);
    const stop = createRelayStopper(server, () => server.close(), `network relay ${listenPort} -> device port ${devicePort} for ${udid}`);
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        // Only the worker on this Mac uses the relay.
        server.listen(listenPort, '127.0.0.1', () => {
            server.removeListener('error', reject);
            resolve();
        });
    });
    server.on('error', err => log.warn('Network relay %s for %s failed: %s', listenPort, udid, describeError(err)));
    return stop;
}
