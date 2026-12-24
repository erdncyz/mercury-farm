// The LG and Roku TVs of the settings. They are no ADB devices: Mercury looks for them at their
// addresses, and starts a worker for each one that answers.
import net from 'node:net'
import {setTimeout as delay} from 'node:timers/promises'
import {ProcessManager} from '../../util/ProcessManager.js'
import wireutil from '../../wire/util.js'
import {
    DeviceAbsentMessage, DeviceHeartbeatMessage, DeviceIntroductionMessage, DeviceLogMessage, DeviceStatus, DeviceStatusMessage,
    ProviderMessage
} from '../../wire/wire.js'
import {createTv, TV_KINDS} from '../tv-device/drivers/index.js'
import {describeTv} from '../tv-device/support/messages.js'
import {TV_ERRORS} from '../tv-device/support/tv-error.js'
import {TvStore} from '../tv-device/support/tv-store.js'

// No "-" at the start: the address becomes an argument of other programs.
const ADDRESS = /^([a-z0-9_][a-z0-9_.-]*|\[[a-f0-9:.]+\])$/i
// A TV needs only the first one; the pool is handed out in pairs because of the Android devices.
const PORTS_PER_WORKER = 2
const CONNECT_TIMEOUT_MS = 3000
// One unanswered attempt can be a busy TV or network; after three it is off.
const MISS_LIMIT = 3
const NAMES = {webos: 'LG TV', roku: 'Roku'}

const TIMING = {
    checkMs: 10_000,
    registerMs: 10_000,
    startMs: 90_000,
    // Below the time after which the farm takes a silent device for gone.
    heartbeatMs: 10_000,
    // Doubles each time nobody answers, so that a TV without viewers is not asked all night.
    askAgainMs: 60_000
}
const MOST_DOUBLINGS = 5

/**
 * @typedef {{kind: import('../tv-device/drivers/index.js').TvKind, host: string, secret: string}} TvSetting
 *   `secret` is the developer password of a Roku or the passphrase of an LG TV's Developer Mode
 */

/**
 * Reads "192.168.1.60=A1B2C3, 192.168.1.61": addresses, and what follows the first "=" is the secret.
 *
 * @param {Partial<Record<import('../tv-device/drivers/index.js').TvKind, string>>} settings
 * @returns {{tvs: TvSetting[], invalid: string[]}} `invalid` holds no secrets
 */
export const parseTvs = settings => {

    /** @type {TvSetting[]} */
    const tvs = []

    /** @type {string[]} */
    const invalid = []
    for (const kind of /** @type {(keyof typeof TV_KINDS)[]} */ (Object.keys(TV_KINDS))) {
        for (const entry of (settings[kind] || '').split(',').filter(text => text.trim())) {
            const end = entry.includes('=') ? entry.indexOf('=') : entry.length
            const host = entry.slice(0, end).trim()
            if (!ADDRESS.test(host)) {
                invalid.push(host)
            }
            else if (!tvs.some(tv => tv.host === host)) {
                tvs.push({kind, host, secret: entry.slice(end + 1).trim()})
            }
        }
    }
    return {tvs, invalid}
}

/** @returns {Promise<boolean>} */
const accepts = (host, port) => new Promise(resolve => {
    const socket = net.connect({host: host.replace(/^\[|\]$/g, ''), port, timeout: CONNECT_TIMEOUT_MS})
    const finish = answer => {
        socket.destroy()
        resolve(answer)
    }
    socket.once('connect', () => finish(true)).once('error', () => finish(false)).once('timeout', () => finish(false))
})

/**
 * @param {{
 *   tvs: TvSetting[],
 *   dataDir: string,
 *   name: string,
 *   solo: string,
 *   push: {send: (frames: any[]) => any},
 *   portPool: import('../../util/ProcessManager.js').ResourcePool<number>,
 *   fork: (tv: TvSetting & {serial: string, screenPort: number, dataDir: string}) => import('node:child_process').ChildProcess,
 *   killTimeout: number,
 *   log: any,
 *   ports?: object,
 *   timing?: Partial<typeof TIMING>
 * }} options `solo` is the channel the farm answers on, and `ports` replace those of real TVs in tests
 */
export const watchTvs = ({tvs, dataDir, name, solo, push, portPool, fork, killTimeout, log, ports, timing}) => {
    const {checkMs, registerMs, startMs, heartbeatMs, askAgainMs} = {...TIMING, ...timing}
    const store = new TvStore(dataDir)

    /** @type {Map<string, () => void>} */
    const registrations = new Map()
    let stopped = false

    const tell = (type, body) => push.send([wireutil.global, wireutil.pack(type, body)])

    /** @type {ProcessManager<{tv: TvSetting}, number>} */
    const workers = new ProcessManager({
        spawn: (serial, {tv}, [screenPort]) => fork({...tv, serial, screenPort, dataDir}),
        onError: async(serial, {tv}, error) => {
            log.error('The worker of the %s at %s ended: %s', NAMES[tv.kind], tv.host, error.message)
            tell(DeviceLogMessage, {
                serial, timestamp: Date.now() / 1000, pid: process.pid, priority: error.name === 'ExitError' ? 7 : 6,
                tag: 'provider', identifier: serial, message: `Device worker failed: ${error.message}`
            })
            // Look for the TV anew instead of starting the worker again: it may be off, have another
            // address by now, or no longer know Mercury.
            await workers.remove(serial)
        },
        onCleanup: serial => tell(DeviceAbsentMessage, {serial})
    }, {killTimeout, resourcePool: portPool})

    /**
     * Puts the TV on the device list, or changes its card there.
     *
     * @param {import('../tv-device/support/messages.js').TvIdentity} identity
     * @param {DeviceStatus} status
     */
    const introduce = async(identity, status) => {
        const {serial} = identity
        const registered = new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                registrations.delete(serial)
                reject(new Error('The farm did not register it'))
            }, registerMs)
            registrations.set(serial, () => {
                clearTimeout(timer)
                registrations.delete(serial)
                resolve(true)
            })
        })
        tell(DeviceIntroductionMessage, {
            serial, status, provider: ProviderMessage.create({channel: solo, name}), deviceType: identity.platform
        })
        await registered
        describeTv(identity, '').forEach(message => push.send([wireutil.global, message]))
    }

    const follow = tv => {
        const label = `${NAMES[tv.kind]} at ${tv.host}`
        const driver = createTv(tv.kind, {host: tv.host, secret: tv.secret, store, ports})
        let timer
        let misses = 0
        let problem = ''

        // The serial of the TV, once it has a worker.
        let serial = ''

        // While somebody has to accept Mercury on the TV: its serial and the heartbeat of its card.
        /** @type {{serial: string, heartbeat: NodeJS.Timeout} | null} */
        let waiting = null
        let askAt = 0
        let unanswered = 0

        // A TV that is off overnight must not fill the log.
        const report = text => {
            if (text && text !== problem) {
                log.warn('%s: %s', label, text)
            }
            problem = text
        }

        const stopWaiting = ({gone}) => {
            if (waiting) {
                clearInterval(waiting.heartbeat)
                if (gone) {
                    tell(DeviceAbsentMessage, {serial: waiting.serial})
                }
                waiting = null
            }
        }

        const showQuestion = () => {
            log.info('%s asks whether Mercury may connect. Accept it with the remote of the TV', label)
            const {identity} = driver
            if (!identity || waiting?.serial === identity.serial) {
                return
            }
            stopWaiting({gone: true})
            waiting = {
                serial: identity.serial,
                heartbeat: setInterval(() => tell(DeviceHeartbeatMessage, {serial: identity.serial}), heartbeatMs)
            }
            introduce(identity, DeviceStatus.UNAUTHORIZED).catch(error => log.warn('%s: %s', label, error.message))
        }

        const attach = async() => {
            await driver.open()
            const {identity} = driver
            if (!identity) {
                return
            }
            if (workers.has(identity.serial)) {
                throw new Error('This TV is in use at another address already')
            }
            await driver.pair({onPrompt: showQuestion})
            driver.close()
            stopWaiting({gone: false})
            unanswered = 0
            if (stopped) {
                return
            }

            serial = identity.serial
            if (!await workers.create(serial, {tv}, {initialState: 'waiting', resourceCount: PORTS_PER_WORKER})) {
                tell(DeviceAbsentMessage, {serial})
                throw new Error('There is no free port for another device')
            }
            try {
                await introduce(identity, DeviceStatus.PREPARING)
                if (!await Promise.race([workers.start(serial), delay(startMs, false, {ref: false})])) {
                    throw new Error('Its worker did not start')
                }
            }
            catch (error) {
                if (workers.has(serial)) {
                    await workers.remove(serial)
                }
                throw error
            }
            tell(DeviceStatusMessage, {serial, status: DeviceStatus.ONLINE})
            log.info('Providing the %s "%s" [%s]', label, identity.marketName, serial)
            if (driver.notice) {
                log.warn('%s: %s', label, driver.notice)
            }
        }

        const check = async() => {
            const attached = Boolean(serial) && workers.has(serial)
            let reachable = false
            for (const port of driver.controlPorts) {
                reachable ||= await accepts(tv.host, port)
            }
            if (!reachable) {
                misses += 1
                if (misses < MISS_LIMIT && (attached || waiting)) {
                    return
                }
                if (attached) {
                    await workers.remove(serial)
                }
                stopWaiting({gone: true})
                // Whoever turns it on again can be asked again.
                askAt = unanswered = 0
                report('It does not answer. Mercury keeps looking for it')
                return
            }
            misses = 0
            if (attached || Date.now() < askAt) {
                return
            }
            await attach()
            report('')
        }

        const run = async() => {
            try {
                await check()
            }
            catch (/** @type {any} */ error) {
                if (error.code === TV_ERRORS.PAIRING_REFUSED) {
                    askAt = Infinity
                    stopWaiting({gone: true})
                    report(`${error.message}. To be asked again, switch the TV off and on`)
                }
                else {
                    if (error.code === TV_ERRORS.PAIRING_EXPIRED) {
                        askAt = Date.now() + askAgainMs * 2 ** Math.min(unanswered, MOST_DOUBLINGS)
                        unanswered += 1
                    }
                    if (!stopped) {
                        report(error.message)
                    }
                }
            }
            driver.close()
            if (!stopped) {
                timer = setTimeout(run, checkMs)
            }
        }
        run()

        return () => {
            clearTimeout(timer)
            driver.close()
            stopWaiting({gone: true})
        }
    }

    const stops = tvs.map(follow)
    return {

        /** The farm has taken in a device. @param {string} serial */
        onRegistered: serial => registrations.get(serial)?.(),
        stop: () => {
            stopped = true
            stops.forEach(stop => stop())
            return workers.cleanup()
        }
    }
}
