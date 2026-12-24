import {execFile} from 'node:child_process'
import {open, readdir, realpath, stat} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join, sep} from 'node:path'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'

const run = promisify(execFile)

const ROOTS = ['application', 'crashes', 'media', 'root']
const FOLDER = 0o40755
// The path of the program that crashed, with the simulator in it, is near the top of a report.
const REPORT_HEAD = 8 * 1024

const entry = (name, {mode = FOLDER, size = 0, mtime = new Date(0)} = {}) => ({
    name, mode, size, mtime: mtime.toISOString(), atime: null, ctime: null, birthtime: null
})

const missing = () => new Error('No such file or folder')

/** The installed apps that have files, as pairs of bundle ID and folder. */
async function installedApps(serial) {
    const {stdout} = await run('/bin/sh', ['-c', 'xcrun simctl listapps "$1" | plutil -convert json -o - -', 'sh', serial],
        {timeout: 15000, maxBuffer: 32 * 1024 * 1024})
    return Object.entries(JSON.parse(stdout)).flatMap(([id, {DataContainer}]) =>
        DataContainer ? [[id, fileURLToPath(DataContainer)]] : [])
}

/**
 * The files of a simulator are folders of this Mac: the files of every app under `/application`,
 * its crash reports, its photos under `/media` and all it has stored under `/root`.
 */
export class SimulatorFiles {
    constructor(serial, {home = homedir(), apps = () => installedApps(serial)} = {}) {
        this.serial = serial
        this.apps = apps
        this.data = join(home, 'Library/Developer/CoreSimulator/Devices', serial, 'data')
        // The simulator has a link to these in its own Library.
        this.logs = join(home, 'Library/Logs/CoreSimulator', serial)
        this.reports = join(home, 'Library/Logs/DiagnosticReports')
    }

    /** @param {string} path such as `/application/com.example.app/Documents` */
    async list(path) {
        const [root, ...rest] = String(path).split('/').filter(Boolean)
        if (!root) {
            return ROOTS.map(name => entry(name))
        }
        if (root === 'application' && !rest.length) {
            return (await this.apps()).map(([id]) => entry(id))
        }
        const folder = root === 'crashes' && !rest.length ? this.reports : await this.locate(path)
        const names = folder === this.reports ? await this.ownReports() : await readdir(folder).catch(() => {
            throw missing()
        })
        const entries = await Promise.all(names.map(async name => {
            // A link that leads nowhere has nothing to open.
            const stats = await stat(join(folder, name)).catch(() => null)
            return stats && entry(name, stats)
        }))
        return entries.filter(Boolean)
    }

    /**
     * Where a file or folder of the simulator is on this Mac.
     *
     * @param {string} path
     * @returns {Promise<string>}
     */
    async locate(path) {
        const [root, ...rest] = String(path).split('/').filter(Boolean)
        if (root === 'crashes') {
            const [name] = rest
            if (rest.length !== 1 || !(await this.ownReports()).includes(name)) {
                throw missing()
            }
            return join(this.reports, name)
        }
        const base = await this.baseOf(root, rest)
        const [file, ...allowed] = await Promise.all([join(base, ...rest), this.data, this.logs].map(target =>
            realpath(target).catch(() => null)))
        // Neither `..` nor a link leads to other files of the Mac.
        if (!file || !allowed.some(folder => folder && (file === folder || file.startsWith(folder + sep)))) {
            throw missing()
        }
        return file
    }

    async baseOf(root, rest) {
        if (root === 'application' && rest.length) {
            const id = rest.shift()
            const app = (await this.apps()).find(([name]) => name === id)
            if (app) {
                return app[1]
            }
        }
        if (root === 'media') {
            return join(this.data, 'Media')
        }
        if (root === 'root') {
            return this.data
        }
        throw missing()
    }

    // The Mac keeps the reports of all its programs in one folder.
    async ownReports() {
        const names = (await readdir(this.reports).catch(() => [])).filter(name => name.endsWith('.ips'))
        const own = await Promise.all(names.map(async name => {
            const file = await open(join(this.reports, name)).catch(() => null)
            if (!file) {
                return false
            }
            try {
                const {buffer, bytesRead} = await file.read(Buffer.alloc(REPORT_HEAD), 0, REPORT_HEAD, 0)
                return buffer.toString('latin1', 0, bytesRead).includes(this.serial)
            }
            finally {
                await file.close()
            }
        }))
        return names.filter((name, index) => own[index])
    }
}
