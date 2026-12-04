import {execFile} from 'node:child_process'
import {mkdtemp, readdir, rm, stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'

// Installs uploaded iOS apps with Apple's own tools: devicectl for devices,
// simctl for simulators. An upload is an .ipa (Payload/<name>.app) or a .zip
// with an .app inside; simulators need an app built for the simulator.

const run = promisify(execFile)
const MAX_OUTPUT = 16 * 1024 * 1024

async function xcrun(args, timeout = 10 * 60000) {
    try {
        return (await run('xcrun', args, {timeout, maxBuffer: MAX_OUTPUT})).stdout
    }
    catch (error) {
        const detail = [error.stderr, error.stdout].filter(Boolean).join('\n').trim()
        throw new Error(`xcrun ${args.slice(0, 3).join(' ')} failed: ${detail || error.message}`, {cause: error})
    }
}

/** The first .app bundle in an extracted archive: Payload/*.app for an .ipa, otherwise searched a few levels down. */
export async function findAppBundle(dir, depth = 3) {
    const entries = await readdir(dir, {withFileTypes: true})
    const apps = entries.filter(entry => entry.isDirectory() && entry.name.endsWith('.app') && !entry.name.startsWith('.'))
    if (apps.length) {
        return join(dir, apps[0].name)
    }
    if (depth <= 0) {
        return null
    }
    const children = entries
        .filter(entry => entry.isDirectory() && entry.name !== '__MACOSX')
        // An .ipa keeps its app in Payload/
        .sort((a, b) => Number(b.name === 'Payload') - Number(a.name === 'Payload'))
    for (const child of children) {
        const found = await findAppBundle(join(dir, child.name), depth - 1)
        if (found) {
            return found
        }
    }
    return null
}

export async function readBundleId(appPath) {
    const {stdout} = await run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleIdentifier', join(appPath, 'Info.plist')])
    const bundleId = stdout.trim()
    if (!bundleId) {
        throw new Error(`No CFBundleIdentifier in ${appPath}`)
    }
    return bundleId
}

/** Maps an install failure to the reply code the UI shows. */
export function installErrorCode(error) {
    const text = String(error?.message || error)
    if (/not (?:been )?built for (?:the )?(?:iOS )?Simulator|incompatible platform|supported architectures|wrong architecture|Bad CPU type/i.test(text)) {
        return 'INSTALL_ERROR_APP_ARCHITECTURE'
    }
    if (/ApplicationVerificationFailed|signature|provisioning profile|not signed|code ?sign|0xe8008015|0xe800801c/i.test(text)) {
        return 'INSTALL_ERROR_APP_SIGNING'
    }
    if (/No \.app bundle/i.test(text)) {
        return 'INSTALL_ERROR_INVALID_PACKAGE'
    }
    return 'INSTALL_ERROR_UNKNOWN'
}

export async function extractApp(archivePath) {
    const dir = await mkdtemp(join(tmpdir(), 'mercury-ios-app-'))
    const cleanup = () => rm(dir, {recursive: true, force: true})
    try {
        // ditto keeps the bundle's symlinks and permissions, which unzip can lose
        await run('/usr/bin/ditto', ['-x', '-k', archivePath, dir], {maxBuffer: MAX_OUTPUT})
        const appPath = await findAppBundle(dir)
        if (!appPath || !(await stat(join(appPath, 'Info.plist')).catch(() => null))) {
            throw new Error('No .app bundle found in the uploaded file (expected an .ipa or a .zip with an .app inside)')
        }
        return {appPath, bundleId: await readBundleId(appPath), cleanup}
    }
    catch (error) {
        await cleanup()
        throw error
    }
}

export function installCommand(udid, appPath, isSimulator) {
    return isSimulator ?
        ['simctl', 'install', udid, appPath] :
        ['devicectl', 'device', 'install', 'app', '--device', udid, appPath]
}

export function launchCommand(udid, bundleId, isSimulator) {
    return isSimulator ?
        ['simctl', 'launch', udid, bundleId] :
        ['devicectl', 'device', 'process', 'launch', '--device', udid, bundleId]
}

export function uninstallCommand(udid, bundleId, isSimulator) {
    return isSimulator ?
        ['simctl', 'uninstall', udid, bundleId] :
        ['devicectl', 'device', 'uninstall', 'app', '--device', udid, bundleId]
}

/** Installs the app in an uploaded archive and returns its bundle identifier. */
export async function installArchive(udid, archivePath, isSimulator) {
    const {appPath, bundleId, cleanup} = await extractApp(archivePath)
    try {
        await xcrun(installCommand(udid, appPath, isSimulator))
        return bundleId
    }
    finally {
        await cleanup()
    }
}

export const launchApp = (udid, bundleId, isSimulator) => xcrun(launchCommand(udid, bundleId, isSimulator), 60000)

export const uninstallApp = (udid, bundleId, isSimulator) => xcrun(uninstallCommand(udid, bundleId, isSimulator), 120000)
