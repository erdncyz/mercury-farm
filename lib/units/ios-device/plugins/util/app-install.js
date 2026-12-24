import {execFile} from 'node:child_process'
import {mkdtemp, open, readdir, rename, rm, stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import logger from '../../../../util/logger.js'

// Installs uploaded iOS apps with Apple's own tools: devicectl for devices,
// simctl for simulators. An upload is an .ipa (Payload/<name>.app) or a .zip
// with an .app inside; a device build sent to a simulator is converted first.

// What a device build has to become to run on a simulator of the same kind.
const SIMULATORS = {
    IOS: {platform: 'iossim', bundle: 'iPhoneSimulator'},
    TVOS: {platform: 'tvossim', bundle: 'AppleTVSimulator'}
}

const log = logger.createLogger('ios-device:app-install')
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

async function readInfo(appPath, key) {
    const {stdout} = await run('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, join(appPath, 'Info.plist')])
    if (!stdout.trim()) {
        throw new Error(`No ${key} in ${appPath}`)
    }
    return stdout.trim()
}

/** Maps an install failure to the reply code the UI shows. */
export function installErrorCode(error) {
    const text = String(error?.message || error)
    if (/not (?:been )?built for (?:the )?(?:iOS )?Simulator|incompatible platform|supported architectures|wrong architecture|Bad CPU type|does not contain code for any platform|can run code for these platforms/i.test(text)) {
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

/** What the page says about an app that Apple's tools did not open or remove. */
export function reasonOf(error) {
    const text = String(error?.message || error)
    if (/not, or could not be, unlocked|reason: Locked/i.test(text)) {
        return 'The device is locked'
    }
    if (/explicitly trusted by the user/i.test(text)) {
        return 'The developer of this app is not trusted on the device yet: Settings > General > VPN & Device Management'
    }
    const lines = text.replace(/^xcrun .*? failed: /, '').replace(/^ERROR: /, '').split('\n').map(line => line.trim()).filter(Boolean)
    // devicectl begins with what went wrong and adds the details, simctl ends with it
    return (/^An error was encountered processing the command/.test(lines[0]) ? lines.at(-1) : lines[0]) || text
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
        return {appPath, bundleId: await readInfo(appPath, 'CFBundleIdentifier'), cleanup}
    }
    catch (error) {
        await cleanup()
        throw error
    }
}

const MACHO_MAGICS = new Set([0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xcafebabf])

async function isMachO(path) {
    const handle = await open(path, 'r')
    try {
        const {bytesRead, buffer} = await handle.read(Buffer.alloc(4), 0, 4, 0)
        return bytesRead === 4 && MACHO_MAGICS.has(buffer.readUInt32BE(0))
    }
    finally {
        await handle.close()
    }
}

/**
 * Mach-O files and nested bundles (deepest first) inside an app bundle.
 * @param {string} dir
 * @param {{binaries: string[], bundles: string[]}} [found]
 */
async function walkBundle(dir, found = {binaries: [], bundles: []}) {
    for (const entry of await readdir(dir, {withFileTypes: true})) {
        const path = join(dir, entry.name)
        if (entry.isDirectory()) {
            await walkBundle(path, found)
            if (/\.(?:app|appex|framework|xpc)$/.test(entry.name)) {
                found.bundles.push(path)
            }
        }
        else if (entry.isFile() && await isMachO(path)) {
            found.binaries.push(path)
        }
    }
    return found
}

/** Reads the platform, deployment target and SDK of a device binary from its build version load command. */
export function parseBuildVersion(vtoolOutput) {
    const [, platform, minos, sdk] = /platform (IOS|TVOS)\s+minos ([\d.]+)\s+sdk ([\d.]+|n\/a)/.exec(vtoolOutput) ||
        /cmd LC_VERSION_MIN_(IPHONEOS|TVOS)\s+cmdsize \d+\s+version ([\d.]+)\s+sdk ([\d.]+|n\/a)/.exec(vtoolOutput) || []
    return platform ? {platform: platform.replace('IPHONEOS', 'IOS'), minos, sdk: sdk === 'n/a' ? minos : sdk} : null
}

const readBuildVersion = async path => parseBuildVersion(await xcrun(['vtool', '-show-build', path], 60000))

async function convertBinaryForSimulator(path) {
    const archs = (await xcrun(['lipo', '-archs', path], 60000)).trim().split(/\s+/)
    if (!archs.includes('arm64')) {
        throw new Error(`${path} has no arm64 code (${archs.join(', ')})`)
    }
    const output = `${path}.mercury-sim`
    if (archs.length > 1) {
        await xcrun(['lipo', path, '-thin', 'arm64', '-output', output], 60000)
        await rename(output, path)
    }
    if (/cryptid 1\b/.test(await xcrun(['otool', '-l', path], 60000))) {
        throw new Error(`${path} is encrypted (an App Store or TestFlight build)`)
    }
    const version = await readBuildVersion(path)
    if (!version) {
        // Already a simulator binary, or not iOS code at all
        return
    }
    await xcrun([
        'vtool', '-set-build-version', SIMULATORS[version.platform].platform, version.minos, version.sdk, '-replace', '-output', output, path
    ], 60000)
    await rename(output, path)
}

/**
 * Turns an arm64 device build into one the simulator accepts, on Apple
 * silicon: every Mach-O is marked as simulator code and the bundle is
 * re-signed ad hoc. Works for unencrypted (Development, Ad Hoc, Enterprise)
 * builds; the app's entitlements are dropped.
 */
export async function convertAppForSimulator(appPath, {bundle}) {
    // Watch apps would need watchOS simulator code and are not used by the iOS simulator
    await rm(join(appPath, 'Watch'), {recursive: true, force: true})
    const {binaries, bundles} = await walkBundle(appPath)
    for (const binary of binaries) {
        await convertBinaryForSimulator(binary)
    }
    await run('/usr/libexec/PlistBuddy', ['-c', `Set :CFBundleSupportedPlatforms:0 ${bundle}`, join(appPath, 'Info.plist')])
        .catch(() => {})
    for (const binary of binaries) {
        await run('/usr/bin/codesign', ['--force', '--sign', '-', binary], {maxBuffer: MAX_OUTPUT})
    }
    for (const path of [...bundles, appPath]) {
        await run('/usr/bin/codesign', ['--force', '--sign', '-', path], {maxBuffer: MAX_OUTPUT})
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
        // The simulators of iOS 18 take a device build without a word and then cannot open it
        const version = isSimulator && await readBuildVersion(join(appPath, await readInfo(appPath, 'CFBundleExecutable')))
        if (version) {
            log.info('"%s" is a device build, converting it for the simulator', bundleId)
            try {
                await convertAppForSimulator(appPath, SIMULATORS[version.platform])
            }
            catch (/** @type {any} */ error) {
                throw new Error(`The device build has the wrong architecture and could not be converted for the simulator: ${error.message}`, {cause: error})
            }
        }
        await xcrun(installCommand(udid, appPath, isSimulator))
        return bundleId
    }
    finally {
        await cleanup()
    }
}

export const launchApp = (udid, bundleId, isSimulator) => xcrun(launchCommand(udid, bundleId, isSimulator), 60000)

export const uninstallApp = (udid, bundleId, isSimulator) => xcrun(uninstallCommand(udid, bundleId, isSimulator), 120000)
