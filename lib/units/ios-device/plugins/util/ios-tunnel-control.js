// Asks Mercury's iOS tunnel daemon (scripts/ios-tunnel-daemon.mjs, a root
// LaunchDaemon) to recreate the RemoteXPC tunnels, then waits until the
// device's tunnel is back in the registry. A tunnel can go stale without its
// forwarder exiting: connections into it are reset until it is recreated.

const CONTROL_URL = process.env.MERCURY_TUNNEL_CONTROL_URL || 'http://127.0.0.1:42315'
const REGISTRY_URL = process.env.MERCURY_TUNNEL_REGISTRY_URL || 'http://127.0.0.1:42314/remotexpc/tunnels'
const TRANSPORT_ERROR_CODES = new Set(['ECONNRESET', 'EPIPE', 'ECONNREFUSED', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH'])

/** Whether a native stream failure looks like a broken tunnel rather than the device or the stream. */
export function isTunnelTransportError(error) {
    for (let current = error, depth = 0; current && depth < 5; current = current.cause, depth++) {
        if (TRANSPORT_ERROR_CODES.has(current.code) || /RemoteXPC transport error/i.test(current.message || '')) {
            return true
        }
    }
    return false
}

export const NATIVE_STREAM_NO_TUNNEL = 'IOS_NATIVE_STREAM_NO_TUNNEL'

/**
 * The error to show when the library knows no tunnel to a device. A cable is enough
 * for an iPhone, while an Apple TV has to be paired for its tunnel once.
 *
 * @param {any} error the library's TunnelAvailabilityError
 * @param {boolean} [tv]
 */
export const noTunnelError = (error, tv = false) => Object.assign(new Error(
    `No RemoteXPC tunnel for this device; run 'mercury ios-tunnel ${tv ? 'pair-tv' : 'install'}' on the host (${error.message})`,
    {cause: error}
), {code: NATIVE_STREAM_NO_TUNNEL})

async function registryEntry(fetch, udid) {
    const response = await fetch(`${REGISTRY_URL}/${encodeURIComponent(udid)}`, {signal: AbortSignal.timeout(3000)})
    return response.ok ? response.json() : null
}

/**
 * Restarts the tunnels and resolves once the device has a tunnel created after
 * the restart. The daemon restarts at most once per cooldown; a refused
 * request still reports when the last restart happened.
 */
export async function restartTunnel(udid, {reason = '', timeoutMs = 45000, fetch = globalThis.fetch, sleep} = {}) {
    sleep ??= ms => new Promise(resolve => setTimeout(resolve, ms))
    let response
    try {
        response = await fetch(`${CONTROL_URL}/restart`, {
            method: 'POST',
            headers: {'content-type': 'application/json'},
            body: JSON.stringify({udid, reason}),
            signal: AbortSignal.timeout(5000)
        })
    }
    catch (error) {
        throw new Error(`The iOS tunnel daemon cannot restart tunnels; run 'mercury update' (${error.message})`, {cause: error})
    }
    if (response.status !== 202 && response.status !== 429) {
        throw new Error(`The iOS tunnel daemon refused the restart (HTTP ${response.status})`)
    }
    const {restartedAt} = await response.json()
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
        const entry = await registryEntry(fetch, udid).catch(() => null)
        if (entry?.address && Number(entry.createdAt) >= Number(restartedAt)) {
            return entry
        }
        await sleep(1000)
    }
    throw new Error(`The RemoteXPC tunnel for ${udid} did not come back within ${timeoutMs} ms`)
}
