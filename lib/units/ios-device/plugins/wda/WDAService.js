import {resolve, join} from 'path'
import logger from '../../../../util/logger.js'
import childProcess from 'child_process'
import assert from 'assert'
import EventEmitter from 'events'
import {createHash} from 'crypto'
import {homedir, tmpdir} from 'os'
import {promisify} from 'util'
import fs from 'fs'
// @ts-ignore
import lockfile from 'proper-lockfile'
import {createRepeatFilter} from './repeat-filter.js'

const log = logger.createLogger('wda')
const lockFilePath = resolve(tmpdir(), 'wda')
fs.writeFileSync(lockFilePath, '')

const XCTESTRUN_TARGET = 'WebDriverAgentRunner'
const SNAPSHOT_XCTESTRUN = 'WebDriverAgentRunner.xctestrun'
const SNAPSHOTS_TO_KEEP = 3

const waitNLock = async(attempt = 0) => {
    try {
        return await lockfile.lock(lockFilePath, {
            stale: 10 * 60 * 1000, // 10 min
            update: 1500 // per 1.5 sec
        })
    }
    catch (/** @type {any} */ e) { // if locked - try again later
        if (e.code !== 'ELOCKED' || ++attempt >= 720) { // max 720 attempts - 30 min
            throw e
        }
        await new Promise(r => setTimeout(r, 2500)) // retry per 2.5 sec
        return waitNLock(attempt)
    }
}

/** @param {string} value */
const sha256 = value => createHash('sha256').update(value).digest('hex')

/** @param {string} path */
const readTextSafe = path => {
    try {
        return fs.readFileSync(path, 'utf8')
    }
    catch {
        return ''
    }
}

/** @param {string} wdaPath */
export const defaultDerivedDataRoot = wdaPath =>
    join(homedir(), 'Library', 'Caches', 'mercury-farm', 'wda', sha256(resolve(wdaPath)).slice(0, 12))

/** @param {boolean} simulator */
export const platformName = simulator => simulator ? 'iphonesimulator' : 'iphoneos'

/**
 * Returns the snapshot directory that already holds a WDA build usable for
 * this device, or null when xcodebuild has to build first.
 *
 * @param {any} state contents of state.json
 * @param {{root: string, fingerprint: string, platform: string, udid: string}} query
 * @returns {string | null}
 */
export function cachedProductsDir(state, {root, fingerprint, platform, udid}) {
    if (!state || state.fingerprint !== fingerprint) {
        return null
    }
    const entry = state.platforms?.[platform]
    if (!entry?.snapshot || !Array.isArray(entry.udids) || !entry.udids.includes(udid)) {
        return null
    }
    const dir = join(root, 'products', entry.snapshot)
    return fs.existsSync(join(dir, SNAPSHOT_XCTESTRUN)) ? dir : null
}

export default class WDAService {

    /**
     * @param {string | null} path wda path
     * @param {{spawn?: Function, execFile?: Function, lock?: Function, derivedDataRoot?: string, xcodeVersion?: string}} [deps]
     */
    constructor(path, deps = {}) {
        if (path) {
            this.wdaPath = path
        }
        else {
            this.wdaPath = resolve(import.meta.dirname, '../../../../../WebDriverAgent')
        }

        /**
         * @type {Object.<string, childProcess.ChildProcess>} amogus
         */
        this.testProcs = {}

        /** @type {Object.<string, Promise<void>>} */
        this.restarts = {}

        /**
         * Called when a running WDA exits without cleanup() asking it to.
         * @type {((udid: string, exit: {code: number | null, signal: string | null, uptimeMs: number}) => void) | null}
         */
        this.onUnexpectedExit = null

        this.spawn = deps.spawn || childProcess.spawn
        this.execFile = deps.execFile || promisify(childProcess.execFile)
        this.lock = deps.lock || waitNLock
        this.xcodeVersion = deps.xcodeVersion
        this.derivedDataRoot = deps.derivedDataRoot ||
            process.env.IOS_WDA_DERIVED_DATA_PATH?.trim() ||
            defaultDerivedDataRoot(this.wdaPath)
        this.alwaysBuild = /^(1|true|yes)$/i.test(process.env.IOS_WDA_FORCE_BUILD?.trim() || '')

        /** @type {Promise<string> | null} */
        this.fingerprintPromise = null

        this.developmentTeam = process.env.IOS_WDA_DEVELOPMENT_TEAM?.trim() || ''
        this.bundleId = process.env.IOS_WDA_BUNDLE_ID?.trim() ||
            (this.developmentTeam ? `com.mercury.WebDriverAgentRunner.${this.developmentTeam}` : '')
        if (this.developmentTeam && !/^[A-Z0-9]{10}$/.test(this.developmentTeam)) {
            throw new Error('IOS_WDA_DEVELOPMENT_TEAM must be a 10-character Apple team identifier')
        }
        if (this.bundleId && !/^[A-Za-z0-9.-]+$/.test(this.bundleId)) {
            throw new Error('IOS_WDA_BUNDLE_ID contains unsupported characters')
        }
    }

    signingArguments() {
        if (!this.developmentTeam) {
            return []
        }
        return [
            `DEVELOPMENT_TEAM=${this.developmentTeam}`,
            'CODE_SIGN_STYLE=Automatic',
            `PRODUCT_BUNDLE_IDENTIFIER=${this.bundleId}`
        ]
    }

    /**
     * Identifies the inputs of a WDA build; a change invalidates every cached build.
     * @returns {Promise<string>}
     */
    fingerprint() {
        if (!this.fingerprintPromise) {
            this.fingerprintPromise = (async() => {
                let xcodeVersion = this.xcodeVersion
                if (typeof xcodeVersion !== 'string') {
                    try {
                        xcodeVersion = String((await this.execFile('xcodebuild', ['-version'])).stdout).trim()
                    }
                    catch {
                        xcodeVersion = ''
                    }
                }
                return sha256(JSON.stringify({
                    wdaPath: resolve(this.wdaPath),
                    wdaVersion: readTextSafe(join(this.wdaPath, '.wda-version')).trim() ||
                        readTextSafe(join(this.wdaPath, 'package.json')),
                    screenPatch: readTextSafe(join(this.wdaPath, '.mercury-screen-patch')).trim(),
                    // Content, not mtime: copies that only re-stamp the file keep the cache.
                    pbxproj: sha256(readTextSafe(join(this.wdaPath, 'WebDriverAgent.xcodeproj', 'project.pbxproj'))),
                    xcodeVersion,
                    developmentTeam: this.developmentTeam,
                    bundleId: this.bundleId
                }))
            })()
        }
        return this.fingerprintPromise
    }

    readState() {
        try {
            return JSON.parse(fs.readFileSync(join(this.derivedDataRoot, 'state.json'), 'utf8'))
        }
        catch {
            return {}
        }
    }

    /** @param {any} state */
    writeState(state) {
        const path = join(this.derivedDataRoot, 'state.json')
        const tmpPath = `${path}.${process.pid}.tmp`
        fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2))
        fs.renameSync(tmpPath, path)
    }

    /**
     * @param {boolean} simulator
     * @param {string} udid
     */
    async buildForTesting(simulator, udid) {
        const buildProc = this.spawn('xcodebuild', [
            '-project', 'WebDriverAgent.xcodeproj',
            '-scheme', 'WebDriverAgentRunner',
            '-destination', `platform=iOS${simulator ? ' Simulator' : ''},id=${udid}`,
            '-derivedDataPath', join(this.derivedDataRoot, 'DerivedData'),
            '-allowProvisioningUpdates',
            ...this.signingArguments(),
            'build-for-testing'
        ], {cwd: this.wdaPath, timeout: 10 * 60 * 1000, stdio: 'inherit'})
        assert(buildProc)
        const [exitCode] = await EventEmitter.once(buildProc, 'exit')
        if (exitCode !== 0) {
            throw Error(
                `Could not build WebDriverAgent (xcodebuild exit ${exitCode}). ` +
                'If the build log says signing requires a development team, set ' +
                'IOS_WDA_DEVELOPMENT_TEAM (and optionally IOS_WDA_BUNDLE_ID) in ' +
                '.ios-provider.env next to the provider and restart it.'
            )
        }
    }

    /**
     * Copies the fresh build products into their own directory so a later
     * rebuild for another device never rewrites files a running launch uses.
     *
     * @param {string} platform
     * @returns {string} snapshot directory name
     */
    snapshotProducts(platform) {
        const productsDir = join(this.derivedDataRoot, 'DerivedData', 'Build', 'Products')
        const entries = fs.readdirSync(productsDir)
        const xctestrun = entries
            .filter(name => name.startsWith(`${XCTESTRUN_TARGET}_${platform}`) && name.endsWith('.xctestrun'))
            .map(name => ({name, mtime: fs.statSync(join(productsDir, name)).mtimeMs}))
            .sort((a, b) => b.mtime - a.mtime)[0]?.name
        if (!xctestrun) {
            throw new Error(`xcodebuild did not produce a ${platform} xctestrun file in ${productsDir}`)
        }

        const snapshot = `${platform}-${Date.now()}-${process.pid}`
        const dest = join(this.derivedDataRoot, 'products', snapshot)
        fs.mkdirSync(dest, {recursive: true})
        for (const name of entries) {
            if (name.endsWith(`-${platform}`) && fs.statSync(join(productsDir, name)).isDirectory()) {
                fs.cpSync(join(productsDir, name), join(dest, name), {
                    recursive: true,
                    verbatimSymlinks: true,
                    mode: fs.constants.COPYFILE_FICLONE
                })
            }
        }
        // Written last: its presence marks a complete snapshot.
        fs.copyFileSync(join(productsDir, xctestrun), join(dest, SNAPSHOT_XCTESTRUN))
        return snapshot
    }

    /** @param {any} state */
    pruneSnapshots(state) {
        const dir = join(this.derivedDataRoot, 'products')
        const referenced = new Set(Object.values(state.platforms || {}).map((/** @type {any} */ e) => e.snapshot))
        let names = []
        try {
            names = fs.readdirSync(dir)
        }
        catch {
            return
        }
        names
            .filter(name => !referenced.has(name))
            .map(name => ({name, mtime: fs.statSync(join(dir, name)).mtimeMs}))
            .sort((a, b) => b.mtime - a.mtime)
            .slice(SNAPSHOTS_TO_KEEP)
            .forEach(({name}) => fs.rmSync(join(dir, name), {recursive: true, force: true}))
    }

    /**
     * Returns a products directory holding a WDA build for this device,
     * building it first when no matching cached build exists. Only this step
     * is serialized across devices.
     *
     * @param {string} udid
     * @param {boolean} simulator
     * @param {boolean} force rebuild even if a cached build matches
     * @returns {Promise<{productsDir: string, built: boolean}>}
     */
    async prepareProducts(udid, simulator, force) {
        const platform = platformName(simulator)
        const fingerprint = await this.fingerprint()
        const root = this.derivedDataRoot
        fs.mkdirSync(root, {recursive: true})

        // state.json is replaced atomically, so a cache hit needs no lock and
        // devices with a cached build never wait behind another device's build.
        const useCache = !force && !this.alwaysBuild
        const quickHit = useCache && cachedProductsDir(this.readState(), {root, fingerprint, platform, udid})
        if (quickHit) {
            log.info('Using cached WebDriverAgent build for %s', udid)
            return {productsDir: quickHit, built: false}
        }

        const unlock = await this.lock()
        try {
            const state = this.readState()
            // Another device may have built it while this one waited for the lock.
            const cached = useCache && cachedProductsDir(state, {root, fingerprint, platform, udid})
            if (cached) {
                log.info('Using cached WebDriverAgent build for %s', udid)
                return {productsDir: cached, built: false}
            }

            log.info('Building WebDriverAgent for %s', udid)
            await this.buildForTesting(simulator, udid)
            const snapshot = this.snapshotProducts(platform)
            const sameInputs = state.fingerprint === fingerprint
            const previous = sameInputs ? state.platforms?.[platform] : null
            const udids = new Set(Array.isArray(previous?.udids) ? previous.udids : [])
            udids.add(udid)
            const nextState = {
                fingerprint,
                platforms: {
                    ...(sameInputs ? state.platforms : {}),
                    [platform]: {snapshot, udids: [...udids], builtAt: new Date().toISOString()}
                }
            }
            this.writeState(nextState)
            this.pruneSnapshots(nextState)
            return {productsDir: join(root, 'products', snapshot), built: true}
        }
        finally {
            await unlock()
        }
    }

    /**
     * Writes a per-device copy of the xctestrun file with the requested ports.
     *
     * @param {string} udid
     * @param {string} productsDir
     * @param {number=} port
     * @param {number=} screenPort
     * @returns {Promise<string>} xctestrun path
     */
    async writeDeviceXctestrun(udid, productsDir, port, screenPort) {
        const path = join(productsDir, `mercury-${udid.replace(/[^A-Za-z0-9-]/g, '_')}.xctestrun`)
        fs.copyFileSync(join(productsDir, SNAPSHOT_XCTESTRUN), path)
        const env = {USE_PORT: port, MJPEG_SERVER_PORT: screenPort}
        for (const [key, value] of Object.entries(env)) {
            if (value) {
                await this.execFile('plutil', [
                    '-replace', `${XCTESTRUN_TARGET}.EnvironmentVariables.${key}`, '-string', String(value), path
                ])
            }
        }
        return path
    }

    /**
     * @param {string} udid
     * @param {string} productsDir
     * @param {number=} port
     * @param {number=} screenPort
     * @param {AbortSignal=} signal
     */
    async launch(udid, productsDir, port, screenPort, signal) {
        const xctestrun = await this.writeDeviceXctestrun(udid, productsDir, port, screenPort)
        signal?.throwIfAborted()
        const testproc = this.spawn('xcodebuild', [
            'test-without-building',
            '-xctestrun', xctestrun,
            '-destination', `id=${udid}`,
            // Mercury stops WDA by ending the test, which xcodebuild counts as a failure and
            // answers with a slow `devicectl diagnose` run that fails anyway (Xcode 15+).
            '-collect-test-diagnostics', 'never'
        ], {cwd: this.wdaPath, stdio: 'pipe'})
        this.testProcs[udid] = testproc
        await new Promise((resolve, reject) => { // Wait for server init
            assert(testproc)
            const onExit = (/** @type {number | null} */ code, /** @type {string | null} */ signal) =>
                reject(new Error(`WebDriverAgent exited before its server started (xcodebuild ${code ?? signal})`))
            testproc.on('exit', onExit)
            const deadline = setTimeout(() => reject(new Error('WebDriverAgent launch timed out')), 60000)
            deadline.unref()
            testproc.once('exit', () => clearTimeout(deadline))
            testproc.once('error', reject)
            testproc?.stdout?.on('data', (chunk) => {
                const findRes = /ServerURLHere->(.*)<-ServerURLHere/g.exec(chunk)
                if (findRes) {
                    clearTimeout(deadline)
                    assert(testproc)
                    testproc.removeListener('exit', onExit)
                    testproc.removeListener('error', reject)
                    resolve(findRes[0])
                }
            })
            testproc?.stdout?.pipe(createRepeatFilter()).pipe(process.stdout)
            testproc?.stderr?.pipe(createRepeatFilter()).pipe(process.stderr)
        })
        const startedAt = Date.now()
        testproc.on('exit', async(/** @type {number | null} */ code, /** @type {string | null} */ signal) => {
            if (this.testProcs[udid] !== testproc) {
                log.info(`WDA process for ${udid} stopped`)
                return
            }
            await this.cleanup(udid)
            log.error(`WDA process for ${udid} exited (xcodebuild ${code ?? signal})`)
            this.onUnexpectedExit?.(udid, {code, signal, uptimeMs: Date.now() - startedAt})
        })
    }

    /**
     * Starts WDA from a cached build when one matches, so devices launch in
     * parallel without waiting for xcodebuild to compile. A cached build that
     * fails to launch (e.g. an expired provisioning profile) is rebuilt once.
     *
     * @param {string} udid device udid
     * @param {number=} port
     * @param {number=} screenPort
     * @returns {Promise<void>} nothing
     * @param {AbortSignal=} signal
     */
    async start(udid, port, screenPort, signal) {
        await this.cleanup(udid)
        signal?.throwIfAborted()
        const simulator = !!port
        try {
            const {productsDir, built} = await this.prepareProducts(udid, simulator, false)
            signal?.throwIfAborted()
            try {
                await this.launch(udid, productsDir, port, screenPort, signal)
            }
            catch (/** @type {any} */ e) {
                signal?.throwIfAborted()
                if (built) {
                    throw e
                }
                log.warn('Cached WebDriverAgent build did not start on %s (%s); rebuilding', udid, e?.message || e)
                await this.cleanup(udid)
                const rebuilt = await this.prepareProducts(udid, simulator, true)
                signal?.throwIfAborted()
                await this.launch(udid, rebuilt.productsDir, port, screenPort, signal)
            }
        }
        catch (e) {
            await this.cleanup(udid)
            throw e
        }
    }

    /**
     * Restarts WDA from the cached build. This is used when XCTest's
     * screenshot service gets wedged while the device itself is still
     * connected. A crash can bring several requests at once; they share one
     * restart, because a second one would leave two xcodebuild runs behind and
     * the one that cannot connect takes WDA down minutes later.
     *
     * @param {string} udid device udid
     * @param {number=} port
     * @param {number=} screenPort
     * @returns {Promise<void>} nothing
     */
    restart(udid, port, screenPort) {
        this.restarts[udid] ??= this.start(udid, port, screenPort).finally(() => {
            delete this.restarts[udid]
        })
        return this.restarts[udid]
    }

    /**
     * @param {string} udid device udid
     * @returns {Promise<void>} nothing
     */
    async cleanup(udid) {
        log.debug('Stopped WDA')
        if (!this.testProcs[udid]) {
            return
        }

        const proc = this.testProcs[udid]
        delete this.testProcs[udid]
        proc.kill(9)
        if (proc.exitCode === null && proc.signalCode === null) {
            await EventEmitter.once(proc, 'exit')
        }
    }
}
