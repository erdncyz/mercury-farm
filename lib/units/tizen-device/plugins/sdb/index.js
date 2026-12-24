import {spawn} from 'child_process'
import {existsSync} from 'fs'
import {homedir} from 'os'
import {extname, join} from 'path'
import {setTimeout as sleep} from 'timers/promises'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../../util/logger.js'

const CONNECT_ATTEMPTS = 15
const CONNECT_PAUSE = 2000

// The TV answers `was_kill` before the app is gone, and opening it for debugging then waits forever.
const KILL_SETTLE = 2000

// Where Samsung's tools put a package on the TV; the TV names its own folder in `sdb capability`.
const TOOL_FOLDER = '/home/owner/share/tmp/sdk_tools'
const OLD_TOOL_FOLDER = '/opt/usr/apps/tmp'

const APP_ID = /^\w[\w.-]*$/
const DEBUG_PORT = /port:\s*(\d+)/
const FINISHED_DEBUG_PORT = /port:\s*\d+\s/

/** The TV has no such command: sdb prints "closed", an open shell "not found". */
const isUnknownCommand = output => !output || /^\s*(error: )?closed\s*$/i.test(output) || /not found\s*$/i.test(output)

/** The command never reached the TV. */
const connectionProblem = output =>
    /^error: .*(offline|not found|no (?:devices|targets)|unauthorized).*$/im.exec(output)?.[0]

/** Samsung's tool: from Tizen Studio (TIZEN_HOME or its usual folder), else from the PATH. */
const sdbPath = () => [process.env.TIZEN_HOME || '', join(homedir(), 'tizen-studio')]
    .map(folder => folder && join(folder, 'tools', 'sdb'))
    .find(path => existsSync(path)) || 'sdb'

/**
 * @param {string[]} args
 * @param {{timeout?: number, onOutput?: (output: string) => unknown}} [options] `onOutput` gets everything printed
 *     so far and ends the command by returning true; some commands stay open after they have answered
 * @returns {Promise<string>} what sdb printed; it reports most failures in words, not in its exit code
 */
const runSdb = (args, {timeout = 20_000, onOutput} = {}) => new Promise((resolve, reject) => {
    const child = spawn(sdbPath(), args, {stdio: ['ignore', 'pipe', 'pipe']})
    let output = ''

    const finish = (settle, value) => {
        clearTimeout(timer)
        settle(value)
    }
    const timer = setTimeout(() => {
        child.kill('SIGKILL')
        finish(reject, new Error(`The TV did not answer within ${timeout / 1000} seconds`))
    }, timeout)

    const read = chunk => {
        output += chunk
        if (onOutput?.(output) === true) {
            child.kill()
            finish(resolve, output.trim())
        }
    }
    child.stdout.setEncoding('utf8').on('data', read)
    child.stderr.setEncoding('utf8').on('data', read)

    child.on('error', (/** @type {any} */ err) => finish(reject, err.code === 'ENOENT' ?
        new Error('Samsung\'s sdb tool was not found. Install Tizen Studio, or set TIZEN_HOME to its folder') :
        err
    ))
    // The first command starts the sdb server, which can keep the pipes open: the end of the command counts.
    child.on('close', () => finish(resolve, output.trim()))
    child.on('exit', () => setTimeout(() => finish(resolve, output.trim()), 500))
})

/**
 * Reads any of the TV's app lists: `vd_applist` prints a block per app, one `---key = value---` line per field,
 * `applist` and `app_launcher --list` a line per app, `'name' 'id'`.
 * @param {string} output
 * @returns {Map<string, string> | null} app names with their ids, or null when this is no list
 */
export const parseApps = output => {

    /** @type {{id: string, name: string}[]} */
    const apps = []

    /** @type {Record<string, string>} */
    let fields = {}

    const endBlock = () => {
        if (fields.app_tizen_id) {
            apps.push({id: fields.app_tizen_id, name: fields.app_title || fields.app_tizen_id})
        }
        fields = {}
    }

    for (const line of output.split(/\r?\n/)) {
        const field = /^\s*-{2,}\s*(\w+)\s*=\s*(.*?)\s*-*\s*$/.exec(line)
        if (field) {
            if (field[1] in fields) {
                endBlock()
            }
            fields[field[1]] = field[2]
            continue
        }

        const pair = /^\s*'(.*)'\s+'([^']+)'\s*$/.exec(line)
        if (pair) {
            apps.push({id: pair[2], name: pair[1] || pair[2]})
        }
    }
    endBlock()

    if (!apps.length && !/apps count:\s*0\b/.test(output) && !/^=+\s*$/m.test(output)) {
        return null
    }

    const list = new Map()
    for (const {id, name} of apps) {
        list.set(list.has(name) ? `${name} (${id})` : name, id)
    }
    return list
}

/** @param {string} output `key:value` lines */
export const parseCapabilities = output => Object.fromEntries(
    output.split(/\r?\n/)
        .map(line => /^(\w+):(.*)$/.exec(line))
        .filter(match => !!match)
        .map(([, key, value]) => [key, value.trim()])
)

/** The line in which the TV says what went wrong, without the app id it starts with. */
export const failureReason = output => {
    const lines = output.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    const line = lines.find(text => /fail|error|denied/i.test(text)) || lines.at(-1) || 'The TV gave no answer'
    return line.replace(/^app_id\[[^\]]*\]\s*/, '')
}

/**
 * A Samsung TV over sdb, Samsung's counterpart of adb.
 *
 * TVs on sale have no shell. They take only a few commands of their own, written `sdb shell 0 <command>`, so these
 * come first; emulators and engineering TVs also run `app_launcher`, which is the fallback.
 */
export class SDBClient {

    /** @type {string | undefined} */
    serial

    /** The name in `sdb devices`, normally the model. */
    name = ''

    /** @type {Record<string, string>} */
    capabilities = {}

    /**
     * @param {string} host
     * @param {number} port
     * @param {{attempts?: number, pause?: number}} [options]
     */
    connect = async(host, port, {attempts = CONNECT_ATTEMPTS, pause = CONNECT_PAUSE} = {}) => {
        const log = logger.createLogger('tizen-device:plugins:sdb')
        const serial = `${host}:${port}`

        for (let attempt = 1; ; attempt++) {
            const answer = await runSdb(['connect', serial], {timeout: 30_000})
            const device = (await this.devices()).find(item => item.serial === serial)

            if (device?.state === 'device') {
                this.serial = serial
                this.name = device.name
                this.capabilities = parseCapabilities(await this.run(['capability']).catch(() => ''))
                return
            }

            const state = device?.state || failureReason(answer)
            if (attempt >= attempts) {
                throw new Error(`The TV does not let sdb in (${state})`)
            }
            if (attempt === 2) {
                log.warn('The TV does not let sdb in yet (%s). If it asks to allow the connection, accept it there', state)
            }
            if (state === 'offline') {
                await runSdb(['disconnect', serial]) // sdb keeps a lost connection and would not open a new one
            }
            await sleep(pause)
        }
    }

    devices = async() => (await runSdb(['devices'])).split(/\r?\n/)
        .map(line => /^(\S+)\s+(device|offline|unauthorized|unknown|locked)\b\s*(.*)$/.exec(line.trim()))
        .filter(match => !!match)
        .map(([, serial, state, name]) => ({serial, state, name: name.replace('<unknown>', '').trim()}))

    /** @type {typeof runSdb} */
    run = async(args, options) => {
        if (!this.serial) {
            throw new Error('The TV is not connected')
        }
        const output = await runSdb(['-s', this.serial, ...args], options)
        const problem = connectionProblem(output)
        if (problem) {
            throw new Error(`The TV is not connected (${problem})`)
        }
        return output
    }

    /** Runs a command in the shell of an emulator or an engineering TV. */
    shell = async(command, options) => {
        const output = await this.run(['shell', command], options)
        if (/^\s*(error: )?closed\s*$/i.test(output)) {
            throw new Error('This TV has no shell')
        }
        return output
    }

    /** @returns {Promise<Map<string, string>>} app names with their ids */
    getApps = async() => {
        for (const command of [['0', 'vd_applist'], ['0', 'applist'], ['app_launcher --list']]) {
            const apps = parseApps(await this.run(['shell', ...command], {timeout: 15_000}))
            if (apps) {
                return apps
            }
        }
        throw new Error('The TV did not list its apps')
    }

    /**
     * Opens an app so that its page can be inspected. The TV does this only for an app that is not running.
     * @param {string} pkg
     * @returns {Promise<{pkg: string, pid: number, port: number}>}
     */
    debugApp = async(pkg) => {
        await this.killApp(pkg)
        await sleep(KILL_SETTLE)

        // Before Tizen 4 the command needs the time it may take.
        const debug = ['0', 'debug', pkg]
        const commands = [debug, [...debug, '300']]
        if (parseInt(this.capabilities.platform_version, 10) < 4) {
            commands.reverse()
        }

        let answer = ''
        for (const command of [...commands, [`app_launcher -w -s ${pkg}`]]) {
            const output = await this.run(['shell', ...command], {
                timeout: 30_000,
                onOutput: text => FINISHED_DEBUG_PORT.test(text)
            })
            const port = Number(DEBUG_PORT.exec(output)?.[1])
            if (port) {
                return {pkg, pid: Number(/pid\s*=\s*(\d+)/.exec(output)?.[1]) || 0, port}
            }
            if (port === 0) {
                throw new Error('The TV opened the app but does not let it be inspected')
            }
            if (!isUnknownCommand(output)) {
                answer = output
                break
            }
        }
        throw new Error(answer ? failureReason(answer) : `The TV did not open ${pkg} for inspection`)
    }

    /** @param {string} pkg */
    killApp = async(pkg, force = true) => {
        if (!APP_ID.test(pkg)) {
            throw new Error(`Not an app id: ${pkg}`)
        }
        const output = await this.run(['shell', '0', 'was_kill', pkg], {timeout: 10_000})
        if (isUnknownCommand(output)) {
            await this.run(['shell', `app_launcher ${force ? '-k' : '-t'} ${pkg}`], {timeout: 10_000})
        }
        return true
    }

    /**
     * @param {string} path a signed .wgt or .tpk
     * @param {string} pkg the app id in the package
     * @param {(percent: number) => void} [onProgress]
     */
    install = async(path, pkg, onProgress) => {
        if (!APP_ID.test(pkg)) {
            throw new Error(`Not an app id: ${pkg}`)
        }
        const oldTv = parseInt(this.capabilities.platform_version, 10) < 3
        const folder = this.capabilities.sdk_toolpath || (oldTv ? OLD_TOOL_FOLDER : TOOL_FOLDER)
        // One name for all of them: without a shell the copy on the TV cannot be deleted.
        const remotePath = `${folder.replace(/\/+$/, '')}/mercury${extname(path)}`

        const copied = await this.run(['push', path, remotePath], {timeout: 5 * 60_000})
        if (/^error:|failed to copy|cannot|denied/im.test(copied)) {
            throw new Error(failureReason(copied))
        }

        const output = await this.run(['shell', '0', 'vd_appinstall', pkg, remotePath], {
            timeout: 5 * 60_000,
            onOutput: text => {
                const percent = [...text.matchAll(/installing\[(\d+)\]/g)].at(-1)?.[1]
                if (percent) {
                    onProgress?.(Number(percent))
                }
            }
        })
        if (/install completed/i.test(output)) {
            return
        }
        if (!isUnknownCommand(output)) {
            throw new Error(failureReason(output))
        }

        const fallback = await this.run(['install', path], {timeout: 5 * 60_000})
        if (!fallback.includes('key[end] val[ok]')) {
            throw new Error(failureReason(fallback))
        }
    }

    /** @param {string} pkg */
    uninstall = async(pkg) => {
        if (!APP_ID.test(pkg)) {
            throw new Error(`Not an app id: ${pkg}`)
        }
        const output = await this.run(['shell', '0', 'vd_appuninstall', pkg], {timeout: 60_000})
        if (/uninstall completed/i.test(output)) {
            return
        }
        if (!isUnknownCommand(output)) {
            throw new Error(failureReason(output))
        }

        // sdb itself takes the package, for a web app the ten characters before the dot.
        const fallback = await this.run(['uninstall', pkg.replace(/^(\w{10})\..+$/, '$1')], {timeout: 60_000})
        if (!fallback.includes('key[end] val[ok]')) {
            throw new Error(failureReason(fallback))
        }
    }

    /** @param {number} localPort @param {number} devicePort */
    forwardPort = async(localPort, devicePort) => {
        const output = await this.run(['forward', `tcp:${localPort}`, `tcp:${devicePort}`])
        if (/^error:/im.test(output)) {
            throw new Error(failureReason(output))
        }
    }

    /** @param {string} remotePath @param {string} localPath */
    pull = async(remotePath, localPath) => {
        const output = await this.run(['pull', remotePath, localPath], {timeout: 5 * 60_000})
        if (/^error:|failed to copy|cannot|denied|does not exist/im.test(output)) {
            throw new Error(failureReason(output))
        }
    }

    /** Asks the TV itself, not the sdb server; throws when it does not answer. */
    ping = async() => {
        const {platform_version: version, profile_name: profile} = parseCapabilities(await this.run(['capability']))
        if (!version && !profile) {
            throw new Error('The TV does not answer')
        }
    }
}

export default syrup.serial()
    .define(() => new SDBClient())
