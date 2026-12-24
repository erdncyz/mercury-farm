import {resolve, join} from 'path'
import logger from '../../../../util/logger.js'
import childProcess from 'child_process'
import assert from 'assert'
import EventEmitter from 'events'
import {createHash, randomUUID} from 'crypto'
import {homedir, tmpdir} from 'os'
import {createInterface} from 'readline'
import {promisify} from 'util'
import {setTimeout as delay} from 'timers/promises'
import fs from 'fs'
// @ts-ignore
import lockfile from 'proper-lockfile'
import {buildFailure, startFailure} from './build-problems.js'
import {createRepeatFilter} from './repeat-filter.js'

const log = logger.createLogger('wda')
const lockFilePath = resolve(tmpdir(), 'wda')
fs.writeFileSync(lockFilePath, '')

// The WebDriverAgent project has a scheme and a test target of the same name for each system.
const RUNNERS = {
    iOS: {target: 'WebDriverAgentRunner', device: 'iphoneos', simulator: 'iphonesimulator'},
    tvOS: {target: 'WebDriverAgentRunner_tvOS', device: 'appletvos', simulator: 'appletvsimulator'}
}
const SNAPSHOT_XCTESTRUN = 'WebDriverAgentRunner.xctestrun'
const SNAPSHOTS_TO_KEEP = 3
// More than xcodebuild writes about a test that did not start
const LAST_OUTPUT = 16384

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
     * @param {{
     *   tv?: boolean, statusUrl?: string,
     *   spawn?: Function, execFile?: Function, lock?: Function, derivedDataRoot?: string, xcodeVersion?: string
     * }} [deps] with statusUrl a launch counts only once WebDriverAgent answers there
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

        this.system = deps.tv ? 'tvOS' : 'iOS'
        this.runner = RUNNERS[this.system]
        this.statusUrl = deps.statusUrl || ''
        // An Apple TV gets the runner over Wi-Fi.
        this.launchTimeoutMs = deps.tv ? 180000 : 60000
        // Over USB it takes a few seconds, unless the phone waits for somebody.
        this.passcodeHintMs = 15000
        this.reachTimeoutMs = 30000
        this.statusIntervalMs = 1000

        /** @type {Object.<string, Promise<void>>} */
        this.restarts = {}

        /**
         * Called when a running WDA exits without cleanup() asking it to.
         * @type {((udid: string, exit: {code: number | null, signal: string | null, uptimeMs: number}) => void) | null}
         */
        this.onUnexpectedExit = null

        /**
         * Called when somebody has to do something about the device while the start goes on.
         * @type {((trouble: {problem: string}) => void) | null}
         */
        this.onTrouble = null

        this.spawn = deps.spawn || childProcess.spawn
        this.execFile = deps.execFile || promisify(childProcess.execFile)
        this.lock = deps.lock || waitNLock
        this.xcodeVersion = deps.xcodeVersion
        this.derivedDataRoot = deps.derivedDataRoot ||
            process.env.IOS_WDA_DERIVED_DATA_PATH?.trim() ||
            defaultDerivedDataRoot(this.wdaPath)
        this.alwaysBuild = /^(1|true|yes)$/i.test(process.env.IOS_WDA_FORCE_BUILD?.trim() || '')
        // Off by default: every device takes one of the places that Apple gives a team per year.
        this.registerDevices = /^(1|true|yes)$/i.test(process.env.IOS_WDA_REGISTER_DEVICES?.trim() || '')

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

    // The app that carries the tests, as iOS lists it.
    get runnerBundleId() {
        return `${this.developmentTeam && this.bundleId || 'com.facebook.WebDriverAgentRunner'}.xctrunner`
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
            '-scheme', this.runner.target,
            '-destination', `platform=${this.system}${simulator ? ' Simulator' : ''},id=${udid}`,
            '-derivedDataPath', join(this.derivedDataRoot, 'DerivedData'),
            '-allowProvisioningUpdates',
            ...(this.registerDevices && !simulator ? ['-allowProvisioningDeviceRegistration'] : []),
            ...this.signingArguments(),
            'build-for-testing'
        ], {cwd: this.wdaPath, timeout: 10 * 60 * 1000, stdio: ['ignore', 'pipe', 'pipe']})
        assert(buildProc)

        /** @type {string[]} */
        const errors = []
        const outputs = [[buildProc.stdout, process.stdout], [buildProc.stderr, process.stderr]].map(async([from, to]) => {
            for await (const line of createInterface({input: from})) {
                to.write(`${line}\n`)
                if (line.includes('error:')) {
                    errors.push(line)
                }
            }
        })
        const [exitCode] = await EventEmitter.once(buildProc, 'exit')
        if (exitCode !== 0) {
            // The last lines can come after the exit. A helper of Xcode may keep the output open much longer.
            await Promise.race([Promise.all(outputs), delay(2000)])
            log.error('xcodebuild could not build WebDriverAgent for %s (exit %s)', udid, exitCode)
            throw buildFailure(errors.join('\n'))
        }
    }

    /**
     * Copies the fresh build products into their own directory so a later
     * rebuild for another device never rewrites files a running launch uses.
     *
     * @param {string} platform
     * @returns {Promise<string>} snapshot directory name
     */
    async snapshotProducts(platform) {
        const productsDir = join(this.derivedDataRoot, 'DerivedData', 'Build', 'Products')
        const entries = fs.readdirSync(productsDir)
        const xctestrun = entries
            .filter(name => name.startsWith(`${this.runner.target}_${platform}`) && name.endsWith('.xctestrun'))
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
        const draft = join(dest, `${SNAPSHOT_XCTESTRUN}.tmp`)
        fs.copyFileSync(join(productsDir, xctestrun), draft)
        await this.nameBuiltApp(draft, entries
            .map(name => join(dest, name, `${this.runner.target}-Runner.app`, 'Info.plist'))
            .find(path => fs.existsSync(path)))
        // Written last: its presence marks a complete snapshot.
        fs.renameSync(draft, join(dest, SNAPSHOT_XCTESTRUN))
        return snapshot
    }

    /**
     * The first build after a change of the signing team names the app of the team before in this
     * file, and the device answers that it has no such app.
     *
     * @param {string} xctestrun
     * @param {string=} infoPlist of the app that was built
     */
    async nameBuiltApp(xctestrun, infoPlist) {
        const bundleId = infoPlist &&
            String((await this.execFile('plutil', ['-extract', 'CFBundleIdentifier', 'raw', infoPlist])).stdout).trim()
        if (bundleId) {
            await this.execFile('plutil', [
                '-replace', `${this.runner.target}.TestHostBundleIdentifier`, '-string', bundleId, xctestrun
            ])
        }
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
        const platform = simulator ? this.runner.simulator : this.runner.device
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
            const snapshot = await this.snapshotProducts(platform)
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
     * @param {string=} launchId WebDriverAgent shows it as build.upgradedAt in /status
     * @returns {Promise<string>} xctestrun path
     */
    async writeDeviceXctestrun(udid, productsDir, port, screenPort, launchId) {
        const path = join(productsDir, `mercury-${udid.replace(/[^A-Za-z0-9-]/g, '_')}.xctestrun`)
        fs.copyFileSync(join(productsDir, SNAPSHOT_XCTESTRUN), path)
        const env = {USE_PORT: port, MJPEG_SERVER_PORT: screenPort, UPGRADE_TIMESTAMP: launchId}
        for (const [key, value] of Object.entries(env)) {
            if (value) {
                await this.execFile('plutil', [
                    '-replace', `${this.runner.target}.EnvironmentVariables.${key}`, '-string', String(value), path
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
        const launchId = this.statusUrl ? randomUUID() : ''
        const xctestrun = await this.writeDeviceXctestrun(udid, productsDir, port, screenPort, launchId)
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
        const settled = new AbortController()
        // iOS wants the passcode before the first test after a restart, and says so on the phone only.
        const mayAskForPasscode = this.system === 'iOS' && !port
        const hint = setTimeout(() => mayAskForPasscode && this.onTrouble?.({problem: 'passcode'}), this.passcodeHintMs)
        let output = ''
        const keepOutput = (/** @type {Buffer} */ chunk) => {
            output = `${output}${chunk}`.slice(-LAST_OUTPUT)
        }
        testproc.stderr?.on('data', keepOutput)
        await new Promise((resolve, reject) => { // Wait for server init
            assert(testproc)
            const onExit = async(/** @type {number | null} */ code, /** @type {string | null} */ signal) => {
                // The last lines can come after the exit. A helper of Xcode may keep the output open much longer.
                await Promise.race([new Promise(resolve => testproc.once('close', resolve)), delay(2000)])
                reject(startFailure(output, code ?? signal))
            }
            testproc.on('exit', onExit)
            let deadline = setTimeout(() => reject(Object.assign(new Error(this.system === 'iOS' ?
                'WebDriverAgent did not start in time. If the phone asks for its passcode (Enable UI Automation), ' +
                    'enter it on the phone and try again' :
                'WebDriverAgent launch timed out'
            ), {forUser: true, problem: mayAskForPasscode ? 'passcode' : undefined})), this.launchTimeoutMs)
            deadline.unref()
            testproc.once('exit', () => clearTimeout(deadline))
            testproc.once('error', reject)
            const started = (/** @type {any} */ result) => {
                clearTimeout(deadline)
                assert(testproc)
                testproc.removeListener('exit', onExit)
                testproc.removeListener('error', reject)
                resolve(result)
            }
            let announced = false
            let strangerAnswers = false
            testproc?.stdout?.on('data', (chunk) => {
                const findRes = /ServerURLHere->(.*)<-ServerURLHere/g.exec(chunk)
                if (!findRes || announced) {
                    return
                }
                announced = true
                if (!launchId) {
                    started(findRes[0])
                    return
                }
                clearTimeout(deadline)
                deadline = setTimeout(() => reject(Object.assign(new Error(strangerAnswers ?
                    'Another WebDriverAgent answers at the address of this device: one that is still running ' +
                        'on it, or one on a device with the same name' :
                    'WebDriverAgent runs on the device, but this Mac cannot reach it over the network'
                ), {unreachable: true, forUser: true})), this.reachTimeoutMs)
                deadline.unref()
            })
            if (launchId) {
                this.waitForAnswer(launchId, settled.signal, answered => {
                    strangerAnswers = answered
                }).then(started, () => {})
            }
            testproc?.stdout?.pipe(createRepeatFilter()).pipe(process.stdout)
            testproc?.stderr?.pipe(createRepeatFilter()).pipe(process.stderr)
        }).finally(() => {
            settled.abort()
            clearTimeout(hint)
            testproc.stderr?.off('data', keepOutput)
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
     * Resolves once the WebDriverAgent of this launch answers at statusUrl.
     *
     * @param {string} launchId
     * @param {AbortSignal} signal
     * @param {(answered: boolean) => void} onStranger tells whether a different one answers there
     */
    async waitForAnswer(launchId, signal, onStranger) {
        for (;;) {
            await delay(this.statusIntervalMs, null, {signal})
            const status = await fetch(this.statusUrl, {signal: AbortSignal.any([signal, AbortSignal.timeout(5000)])})
                .then(response => response.json())
                .catch(() => null)
            if (status?.value?.build?.upgradedAt === launchId) {
                return
            }
            onStranger(Boolean(status?.value?.build))
        }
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
                if (built || e?.unreachable || e?.problem === 'locked') {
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
