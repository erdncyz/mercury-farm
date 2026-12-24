#!/usr/bin/env node
// Apple TV tunnels for Mercury's iOS tunnel LaunchDaemon.
//
// tunnel-creation.mjs opens its tunnels over USB, which current Apple TVs do
// not have. This script finds the Apple TVs paired with this Mac on the
// network, keeps a tunnel open to each of them and publishes it in the same
// registry, where the device workers look for iPhones too.
//
// scripts/ios-tunnel.sh installs it next to the daemon and runs it in two ways:
//
//   (no argument)  by the daemon, as root
//        daemon -> {restart: udid}          recreate the tunnel of that TV
//        daemon <- {appleTvs: [udid, ...]}  the paired Apple TVs
//   pair [name]    by 'mercury ios-tunnel pair-tv', as the user
//
// It does nothing until a TV is paired. Only Node.js built-ins and the library:
// this file is copied alone next to node_modules.

import net from 'node:net'
import {setTimeout as delay} from 'node:timers/promises'
import {
    AppleTVPairingService, AppleTVTunnelService, TunnelManager, UserInputService, discoverServices, servicesToCatalog
} from 'appium-ios-remotexpc'

const REGISTRY_URL = process.env.MERCURY_TUNNEL_REGISTRY_URL || 'http://127.0.0.1:42314/remotexpc/tunnels'
const CHECK_INTERVAL_MS = Number(process.env.MERCURY_APPLETV_CHECK_INTERVAL_MS) || 20000
const PROBE_TIMEOUT_MS = 5000
const DISCOVERY_MS = 5000
const CONNECT_TIMEOUT_MS = 20000
// macOS' own device daemon is paused during every attempt, so a TV that keeps
// refusing is asked less and less often.
const FIRST_RETRY_MS = 15000
const LAST_RETRY_MS = 5 * 60 * 1000

/** @type {Map<string, {entry: any, connection: any, misses: number}>} */
const tunnels = new Map()

/** @type {Map<string, {at: number, wait: number}>} */
const retries = new Map()

/** @type {Map<string, string>} the last line about each TV; a lasting problem is logged once */
const reported = new Map()
let announced = ''
let stopping = false

const log = message => console.log(`${new Date().toISOString()} mercury-appletv-tunnel ${message}`)

function report(udid, message) {
    if (reported.get(udid) !== message) {
        reported.set(udid, message)
        log(`Apple TV ${udid}: ${message}`)
    }
}

// The pairing keeps the UDID in capitals. Registry keys are case-sensitive and
// the older 40-digit UDIDs are lower case everywhere else.
const registryUdid = udid => udid.length === 40 ? udid.toLowerCase() : udid.toUpperCase()

const isOpen = entry => Object.keys(entry?.services || {}).length > 0

/** Rejects after the time limit. A result that still comes later goes to `discard`. */
function within(ms, work, discard = () => {}) {
    let timer
    let late = false
    work.then(result => late && discard(result)).catch(() => {})
    const limit = new Promise((_, reject) => {
        timer = setTimeout(() => {
            late = true
            reject(new Error(`no answer within ${ms / 1000} s`))
        }, ms)
    })
    return Promise.race([work, limit]).finally(() => clearTimeout(timer))
}

/** What the registry knows, or null while tunnel-creation is not running. */
async function registry() {
    try {
        const response = await fetch(REGISTRY_URL, {signal: AbortSignal.timeout(5000)})
        return response.ok ? (await response.json()).tunnels || {} : null
    }
    catch {
        return null
    }
}

const publish = entry => fetch(`${REGISTRY_URL}/${encodeURIComponent(entry.udid)}`, {
    method: 'PUT',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify(entry),
    signal: AbortSignal.timeout(5000)
}).catch(error => log(`registry error: ${error.message}`))

// tunnel-creation keeps the registry in memory and starts empty. It has no way
// to remove an entry either: one without services counts as not connected.
async function syncRegistry(udids) {
    const published = await registry()
    for (const udid of published ? udids : []) {
        const entry = tunnels.get(udid)?.entry
        if (entry ? published[udid]?.createdAt !== entry.createdAt : isOpen(published[udid])) {
            await publish(entry || {...published[udid], services: {}})
        }
    }
}

/** UDID and pair record of every Apple TV paired with this Mac. */
async function pairedTvs() {
    const {storage} = new AppleTVTunnelService()
    const tvs = new Map()
    for (const id of await storage.getAvailableDeviceIds()) {
        const record = await storage.load(id)
        if (record?.remotePairingUdid) {
            tvs.set(registryUdid(record.remotePairingUdid), id)
        }
    }
    return tvs
}

function closeTunnel(udid, reason) {
    const tunnel = tunnels.get(udid)
    if (tunnel) {
        tunnels.delete(udid)
        report(udid, `tunnel closed: ${reason}`)
        tunnel.connection.closer().catch(() => {})
    }
}

async function openTunnel(udid, recordId, devices) {
    const service = new AppleTVTunnelService()
    let connection
    let death = ''
    try {
        const {tcpSocket, psk, device} = await within(CONNECT_TIMEOUT_MS,
            service.startTunnel(recordId, undefined, {devices}), late => late.tcpSocket.destroy())
        connection = await within(CONNECT_TIMEOUT_MS, TunnelManager.getTunnelPsk(tcpSocket, {psk}, {
            onDead(reason) {
                death = reason || 'connection lost'
                if (connection && tunnels.get(udid)?.connection === connection) {
                    closeTunnel(udid, death)
                    check()
                }
            }
        }), late => late.closer())
        const {Address: address, RsdPort: rsdPort} = connection
        const services = servicesToCatalog(await within(CONNECT_TIMEOUT_MS, discoverServices(udid, address, rsdPort)))
        if (death || stopping) {
            throw new Error(death || 'stopping')
        }
        const now = Date.now()
        tunnels.set(udid, {connection, misses: 0, entry: {
            udid, deviceId: 0, address, rsdPort, services, connectionType: 'WiFi', productId: 0,
            createdAt: now, catalogUpdatedAt: now, lastUpdated: now
        }})
        retries.delete(udid)
        report(udid, `tunnel open to "${device.name}"`)
    }
    catch (error) {
        connection?.closer().catch(() => {})
        if (/No discovered device matched/.test(error.message)) {
            report(udid, 'not found on the network; it must be awake and on the same network as this Mac')
            return
        }
        const wait = Math.min(LAST_RETRY_MS, (retries.get(udid)?.wait || FIRST_RETRY_MS / 2) * 2)
        retries.set(udid, {at: Date.now() + wait, wait})
        report(udid, `no tunnel: ${error.message}`)
    }
    finally {
        // Also lets macOS' device daemon go on if the attempt ran out of time.
        service.disconnect()
    }
}

/** Whether the TV still answers. A tunnel to one that lost its power looks open for minutes. */
function answers({address, rsdPort}) {
    return new Promise(resolve => {
        const socket = net.connect({host: address, port: rsdPort, timeout: PROBE_TIMEOUT_MS})
        const done = result => {
            socket.destroy()
            resolve(result)
        }
        socket.once('connect', () => done(true))
        socket.once('timeout', () => done(false))
        socket.once('error', () => done(false))
    })
}

async function checkTvs() {
    const paired = await pairedTvs()
    const appleTvs = [...paired.keys()]
    if (announced !== String(appleTvs)) {
        announced = String(appleTvs)
        process.send?.({appleTvs})
    }
    if (!appleTvs.length) {
        return
    }

    await Promise.all([...tunnels].map(async([udid, tunnel]) => {
        tunnel.misses = await answers(tunnel.entry) ? 0 : tunnel.misses + 1
        if (tunnel.misses > 1 && tunnels.get(udid) === tunnel) {
            closeTunnel(udid, 'the TV no longer answers')
        }
    }))
    await syncRegistry(appleTvs)

    const missing = appleTvs.filter(udid => !tunnels.has(udid) && !(retries.get(udid)?.at > Date.now()))
    if (!missing.length || stopping) {
        return
    }
    // Finding nothing at all is an error to the library.
    const devices = await new AppleTVTunnelService().discoverDevices({timeoutMs: DISCOVERY_MS}).catch(() => [])
    for (const udid of missing) {
        if (!stopping) {
            await openTunnel(udid, paired.get(udid), devices)
        }
    }
    await syncRegistry(appleTvs)
}

let running = false
let again = false

// One check at a time: attempts to several TVs at once would pause and resume
// macOS' device daemon against each other.
async function check() {
    again = true
    if (running) {
        return
    }
    running = true
    while (again && !stopping) {
        again = false
        await checkTvs().catch(error => log(`check failed: ${error.stack || error}`))
    }
    running = false
}

async function stop(code = 0) {
    if (!stopping) {
        stopping = true
        await Promise.allSettled([...tunnels.values()].map(({connection}) => connection.closer()))
        process.exit(code)
    }
}

function run() {
    process.on('message', message => {
        if (message?.restart) {
            retries.delete(message.restart)
            closeTunnel(message.restart, 'a device worker asked for a new one')
            check()
        }
    })
    // The daemon is gone.
    process.on('disconnect', () => stop())
    for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
        process.on(signal, () => stop())
    }
    for (const event of ['uncaughtException', 'unhandledRejection']) {
        process.on(event, error => {
            log(`${event}: ${error?.stack || error}`)
            stop(1)
        })
    }
    check()
    setInterval(check, CHECK_INTERVAL_MS)
}

async function pair(name) {
    const service = new AppleTVPairingService(new UserInputService())
    console.log('Looking for Apple TVs in pairing mode...')
    const devices = await service.discoverDevices({timeoutMs: 2 * DISCOVERY_MS})
    if (!devices.length) {
        throw new Error('No Apple TV in pairing mode. On the TV open Settings > Remotes and Devices > ' +
            'Remote App and Devices and leave that screen open. The TV and this Mac must be on the same network.')
    }
    const result = await service.discoverAndPair(name, {devices})
    if (!result.success) {
        throw result.error
    }

    const udid = registryUdid(result.deviceId)
    console.log(`Paired with Apple TV ${udid}. Waiting for its tunnel...`)
    const deadline = Date.now() + 90000
    while (Date.now() < deadline) {
        if (isOpen((await registry())?.[udid])) {
            console.log('Its tunnel is open.')
            return
        }
        await delay(2000)
    }
    throw new Error("The TV is paired but its tunnel is not open yet. Check 'mercury ios-tunnel status' " +
        'and /Library/Logs/mercury-ios-tunnel.log.')
}

if (process.argv[2] === 'pair') {
    try {
        await pair(process.argv[3])
    }
    catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
    process.exit()
}
else {
    run()
}
