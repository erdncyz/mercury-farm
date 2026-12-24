import {execFile} from 'node:child_process'
import {promisify} from 'node:util'

// Apple TV helpers shared by the iOS provider and its device workers.
//
// Current Apple TVs have no USB port, so usbmuxd never reports one. Xcode pairs
// them over the network instead, and devicectl lists what it paired.

const run = promisify(execFile)

// tvOS lays its interface out in 1920x1080 points, also on a 4K screen.
export const TV_SCREEN = Object.freeze({width: 1920, height: 1080, scale: 1, rotation: 0})

/** Stands in for the native device where WebDriverAgent does the work, below tvOS 27. */
export const createTvDevice = () => ({
    display: async() => ({...TV_SCREEN}),
    close() {}
})

/**
 * Loads Apple's developer image on the TV unless it is there already. The screen and
 * input services of tvOS 27 come with it, and a restart of the TV removes it.
 *
 * @param {string} udid
 */
export async function mountDeveloperImage(udid, exec = run) {
    try {
        await exec('xcrun', ['devicectl', 'device', 'info', 'ddiServices', '--device', udid, '--quiet'], {timeout: 45000})
    }
    catch (/** @type {any} */ err) {
        const reason = String(err?.stderr || '').trim().split('\n')[0] || err?.message
        throw new Error(`The developer image could not be loaded on the Apple TV: ${reason}`, {cause: err})
    }
}

/**
 * Starts a service of the developer image, loading the image first where it is missing.
 *
 * @template T
 * @param {string} udid
 * @param {() => Promise<T>} start
 * @returns {Promise<T>}
 */
export async function withDeveloperImage(udid, start, mount = mountDeveloperImage) {
    try {
        return await start()
    }
    catch (/** @type {any} */ err) {
        if (!/not found in tunnel catalog/.test(err?.message || '')) {
            throw err
        }
        await mount(udid)
        return start()
    }
}

/** @param {{os_version?: string} | null | undefined} deviceInfo */
export const isTvOs = deviceInfo => /^tvOS\b/.test(deviceInfo?.os_version || '')

/** @param {string | null | undefined} productType AppleTV14,1, iPhone18,2, ... */
export const osNameOf = productType => /^AppleTV/.test(productType || '') ? 'tvOS' : 'iOS'

const strings = values => values.flat().filter(value => typeof value === 'string' && value)

/**
 * One device from devicectl. Xcode 27 also prints the fields under `properties`
 * and announces the removal of the three older dictionaries.
 *
 * @param {any} device
 */
export function describeDevice(device) {
    const oldHardware = device?.hardwareProperties || {}
    const oldDevice = device?.deviceProperties || {}
    const oldConnection = device?.connectionProperties || {}
    const {hardware = {}, software = {}, state = {}, connection = {}} = device?.properties || {}

    return {
        udid: oldHardware.udid || hardware.udid || '',
        name: oldDevice.name || state.name || '',
        platform: oldHardware.platform || hardware.osPlatform || '',
        osVersion: oldDevice.osVersionNumber || software.osVersionNumber?.stringValue || '',
        marketingName: oldHardware.marketingName || hardware.marketingName || '',
        productType: oldHardware.productType || hardware.productType || '',
        architecture: oldHardware.cpuType?.name || 'arm64',
        simulated: (oldHardware.reality || hardware.fidelity) === 'simulated',
        paired: (oldConnection.pairingState || connection.pairingState) === 'paired',
        available: (oldConnection.tunnelState || connection.state || 'unavailable') !== 'unavailable',
        hostnames: strings([
            oldConnection.potentialHostnames || connection.potentialHostnames || [],
            oldConnection.localHostnames || connection.localHostnames || []
        ]),
        tunnelAddress: oldConnection.tunnelIPAddress || connection.tunnelIPAddress || ''
    }
}

/** Every device devicectl knows. It answers from memory and connects to none of them. */
export async function listDevices(exec = run) {
    const {stdout} = await exec('xcrun', ['devicectl', 'list', 'devices', '--json-output', '-', '--quiet'],
        {timeout: 20000, maxBuffer: 16 * 1024 * 1024})
    return (JSON.parse(stdout)?.result?.devices || []).map(describeDevice)
}

// living-room.coredevice.local -> living-room.local. The other host names devicectl
// lists are the UDID and its own identifier, which mean nothing to the network.
const networkNames = device => [...new Set(device.hostnames
    .map(host => /^(.+)\.coredevice\.local\.?$/i.exec(host)?.[1].toLowerCase())
    .filter(name => name && name !== device.udid.toLowerCase() && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(name))
    .map(name => `${name}.local`))]

/**
 * Addresses where WebDriverAgent on the TV may answer, best first. The tunnel
 * Xcode keeps open while WebDriverAgent runs always leads to this TV. Its name
 * on the local network is left out when another device goes by the same name,
 * which would put that one under control instead.
 *
 * @param {ReturnType<typeof describeDevice>} tv
 * @param {ReturnType<typeof describeDevice>[]} [devices] every known device
 * @returns {string[]}
 */
export function tvHosts(tv, devices = []) {
    const taken = devices.filter(device => device.udid !== tv.udid).flatMap(networkNames)
    return strings([tv.tunnelAddress, networkNames(tv).filter(name => !taken.includes(name))])
}

// The name is typed by hand in the settings: ignore case and curly quotes.
const normalizeName = value => value.normalize('NFC').replace(/[\u2018\u2019]/g, '\'').trim().toLowerCase()

/**
 * Parses IOS_APPLE_TVS: names or UDIDs separated by commas, or "all".
 *
 * @param {string | null | undefined} value
 */
export function parseAppleTvs(value) {
    const names = String(value || '').split(',').map(normalizeName).filter(Boolean)
    const all = names.includes('all')
    return {
        enabled: names.length > 0,
        wanted: all ? [] : names,

        /** @param {{udid: string, name: string}} tv */
        matches: tv => all || names.includes(normalizeName(tv.udid)) || names.includes(normalizeName(tv.name))
    }
}

const HOW_TO_PAIR = 'pair it in Xcode (Open Developer Tool > Device Hub, or Window > Devices and Simulators in older versions)'

/**
 * Follows the Apple TVs Mercury may use. A reachable TV is reported on every
 * check: the provider ignores one it already has and takes back one it lost.
 *
 * @param {{
 *   appleTvs: ReturnType<typeof parseAppleTvs>,
 *   onAttach: (tv: {udid: string, name: string, hosts: () => string[]}) => any,
 *   onDetach: (udid: string) => any,
 *   log: any,
 *   list?: () => Promise<ReturnType<typeof describeDevice>[]>,
 *   intervalMs?: number,
 *   missLimit?: number
 * }} options
 */
export function watchAppleTvs({
    appleTvs, onAttach, onDetach, log, list = listDevices, intervalMs = 15000, missLimit = 3
}) {

    /** @type {Map<string, {name: string, hosts: string[], misses: number}>} */
    const present = new Map()
    const reported = new Set()
    let timer
    let stopped = false

    // A problem comes back on every check; one line is enough until it is solved.
    const report = (problem, exists, ...message) => {
        if (exists && !reported.has(problem)) {
            log.warn(...message)
        }
        reported[exists ? 'add' : 'delete'](problem)
    }

    const check = async() => {
        let devices
        try {
            devices = await list()
            report('devicectl', false)
        }
        catch (/** @type {any} */ err) {
            // This says nothing about the TVs, so none of them counts as missing.
            report('devicectl', true, 'Could not ask devicectl for Apple TVs: %s', err?.message || err)
            return
        }
        const tvs = devices.filter(device => device.platform === 'tvOS' && !device.simulated && appleTvs.matches(device))

        for (const name of appleTvs.wanted) {
            const known = tvs.some(tv => normalizeName(tv.udid) === name || normalizeName(tv.name) === name)
            report(`unknown ${name}`, !known,
                `This Mac knows no Apple TV called "%s"; ${HOW_TO_PAIR}`, name)
        }

        const reachable = new Set()
        for (const tv of tvs) {
            const paired = tv.paired && Boolean(tv.udid)
            report(`unpaired ${tv.name}`, !paired,
                `Apple TV "%s" is not paired with this Mac; ${HOW_TO_PAIR}`, tv.name)
            if (!paired) {
                continue
            }
            report(`away ${tv.udid}`, !tv.available,
                'Apple TV "%s" does not answer; it must be awake and on the same network as this Mac', tv.name)
            if (!tv.available || stopped) {
                continue
            }

            reachable.add(tv.udid)
            const entry = present.get(tv.udid) || {name: tv.name, hosts: [], misses: 0}
            entry.misses = 0
            entry.hosts = tvHosts(tv, devices)
            present.set(tv.udid, entry)
            await onAttach({udid: tv.udid, name: tv.name, hosts: () => entry.hosts})
        }

        for (const [udid, entry] of present) {
            if (reachable.has(udid) || stopped) {
                continue
            }
            entry.misses += 1
            if (entry.misses >= missLimit) {
                present.delete(udid)
                await onDetach(udid)
            }
        }
    }

    const loop = async() => {
        await check().catch(err => log.error('Apple TV check failed: %s', err?.stack || err))
        if (!stopped) {
            timer = setTimeout(loop, intervalMs)
        }
    }
    loop()

    return {
        stop() {
            stopped = true
            clearTimeout(timer)
        }
    }
}
