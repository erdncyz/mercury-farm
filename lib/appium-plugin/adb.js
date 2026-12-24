import {execFile} from 'node:child_process'
import {existsSync} from 'node:fs'
import path from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'

// Mercury exposes Android devices as remote ADB endpoints (host:port). UiAutomator2
// only drives serials that `adb devices` lists, so connect the endpoint first.
const REMOTE_ADB_SERIAL = /^(?:[a-z0-9_.-]+|\[[a-f0-9:]+\]):[0-9]{1,5}$/i

function capabilitySets(args) {
    return args
        .filter(arg => arg && typeof arg === 'object' && ('alwaysMatch' in arg || 'firstMatch' in arg))
        .flatMap(({alwaysMatch = {}, firstMatch = [{}]}) =>
            (firstMatch.length ? firstMatch : [{}]).map(match => ({...alwaysMatch, ...match})))
}

export function remoteAdbSerial(args) {
    for (const caps of capabilitySets(args)) {
        const udid = caps['appium:udid'] ?? caps.udid
        if (String(caps.platformName).toLowerCase() === 'android' && REMOTE_ADB_SERIAL.test(udid || '')) {
            return udid
        }
    }
    return null
}

export function adbBinary(env = process.env) {
    for (const home of [env.ANDROID_HOME, env.ANDROID_SDK_ROOT]) {
        const adb = home && path.join(home, 'platform-tools', 'adb')
        if (adb && existsSync(adb)) {
            return adb
        }
    }
    return 'adb'
}

// ADB reports most failures on stderr with a non-zero exit; the text is what matters.
function runAdb(args) {
    return new Promise(resolve => {
        execFile(adbBinary(), args, {timeout: 15000}, (error, stdout, stderr) => {
            resolve(`${stdout || ''}${stderr || ''}${error && !stdout && !stderr ? error.message : ''}`.trim())
        })
    })
}

export async function prepareRemoteAdb(args, {run = runAdb, wait = sleep, readyTimeoutMs = 20000} = {}) {
    const serial = remoteAdbSerial(args)
    if (!serial) {
        return null
    }
    let state = ''
    let unauthorized = false
    // An offline endpoint is reconnected once; Mercury's bridge drops stale ADB transports.
    for (let attempt = 0; attempt < 2; attempt++) {
        await run(['connect', serial])
        const deadline = Date.now() + readyTimeoutMs
        for (;;) {
            state = await run(['-s', serial, 'get-state'])
            if (state === 'device') {
                return serial
            }
            // ADB reports "unauthorized" during every key handshake, so it is only
            // final when the endpoint never becomes ready.
            unauthorized ||= /unauthorized/i.test(state)
            if (Date.now() >= deadline) {
                break
            }
            await wait(500)
        }
        await run(['disconnect', serial])
    }
    if (unauthorized) {
        throw new Error(`The device rejected the ADB key of the Appium host (${serial}). ` +
            'Mercury trusts the key of its own Mac after `mercury update`; run it on the Mercury Mac, ' +
            'or add ~/.android/adbkey.pub of the Appium host in Settings > Keys > ADB Keys.')
    }
    // A rejected key often shows only as "offline": the bridge drops the connection.
    throw new Error(`The remote ADB endpoint ${serial} did not become ready: ${state || 'no response'}. ` +
        'Check that the device is still reserved; if it is, run `mercury update` on the Mercury Mac so it trusts its ADB key.')
}

// The host ADB server keeps reconnecting to every endpoint it once connected.
// After the session the endpoint belongs to the next Mercury user, so drop it.
export async function releaseRemoteAdb(serial, {run = runAdb} = {}) {
    if (serial) {
        await run(['disconnect', serial])
    }
}

export function sessionIdOf(result) {
    const value = result?.value ?? result
    return Array.isArray(value) && typeof value[0] === 'string' ? value[0] : null
}

/**
 * The running sessions and their remote ADB endpoints. An endpoint is disconnected after its last session: the
 * next user of a device can already have a session on it while the one before is still being cleaned up.
 */
export class RemoteSessions {
    endpoints = new Map()

    /** The endpoints that are being disconnected right now */
    releases = new Map()

    constructor({prepare = prepareRemoteAdb, release = releaseRemoteAdb, wait = sleep} = {}) {
        this.prepare = prepare
        this.release = release
        this.wait = wait
    }

    // Connects the endpoint, lets the driver create the session and disconnects again
    // when no session comes of it. Appium reports most driver failures as a returned
    // {protocol, error} rather than a throw, so a missing session id counts as failure.
    // Without this the Mac's adb keeps an offline endpoint that breaks the next reservation.
    async start(args, next) {
        const starting = Symbol('starting')
        const endpoint = remoteAdbSerial(args)
        this.endpoints.set(starting, endpoint)
        try {
            await this.releases.get(endpoint)
            const serial = await this.prepare(args)
            const result = await next()
            const id = sessionIdOf(result)
            if (serial && id) {
                this.endpoints.set(id, serial)
            }
            return {serial, id, result}
        }
        finally {
            await this.end(starting)
        }
    }

    /** @returns {Promise<string | null>} the endpoint, if it was disconnected */
    async end(session) {
        const serial = this.endpoints.get(session)
        this.endpoints.delete(session)
        if (!serial || [...this.endpoints.values()].includes(serial)) {
            return null
        }
        const release = this.release(serial).finally(() => this.releases.delete(serial))
        this.releases.set(serial, release)
        await release
        return serial
    }

    /** A driver that ends its session still needs the device, and forgets the id of the session at the end. */
    async whenCleanedUp(driver, attempts = 60) {
        while (driver.sessionId && attempts--) {
            await this.wait(500, null, {ref: false})
        }
    }
}
