import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {EventEmitter, once} from 'node:events'
import {copyFile, mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import install from '../lib/units/ios-device/plugins/install.js'
import {
    findAppBundle,
    installCommand,
    installErrorCode,
    launchCommand,
    parseBuildVersion,
    reasonOf,
    uninstallCommand
} from '../lib/units/ios-device/plugins/util/app-install.js'
import {WireRouter} from '../lib/wire/router.js'
import wireutil from '../lib/wire/util.js'
import {Envelope, InstallMessage, TransactionDoneMessage, UninstallMessage} from '../lib/wire/wire.js'
import {useFakeXcrun} from './fakes/simulator.js'

async function tree(paths) {
    const root = await mkdtemp(join(tmpdir(), 'app-install-test-'))
    for (const path of paths) {
        await mkdir(join(root, path), {recursive: true})
    }
    return root
}

test('finds the app in an .ipa, a zipped .app and a zip with a folder around it', async() => {
    const ipa = await tree(['Payload/Demo.app', 'Symbols/Other.app'])
    const zipped = await tree(['Demo.app'])
    const nested = await tree(['__MACOSX/Demo.app', 'build/Debug-iphonesimulator/Demo.app'])
    const empty = await tree(['docs'])
    try {
        assert.equal(await findAppBundle(ipa), join(ipa, 'Payload/Demo.app'))
        assert.equal(await findAppBundle(zipped), join(zipped, 'Demo.app'))
        assert.equal(await findAppBundle(nested), join(nested, 'build/Debug-iphonesimulator/Demo.app'))
        assert.equal(await findAppBundle(empty), null)
    }
    finally {
        await Promise.all([ipa, zipped, nested, empty].map(dir => rm(dir, {recursive: true, force: true})))
    }
})

test('devices use devicectl and simulators use simctl', () => {
    assert.deepEqual(installCommand('UDID', '/a/Demo.app', false),
        ['devicectl', 'device', 'install', 'app', '--device', 'UDID', '/a/Demo.app'])
    assert.deepEqual(installCommand('SIM', '/a/Demo.app', true), ['simctl', 'install', 'SIM', '/a/Demo.app'])
    assert.deepEqual(launchCommand('UDID', 'com.demo', false),
        ['devicectl', 'device', 'process', 'launch', '--device', 'UDID', 'com.demo'])
    assert.deepEqual(launchCommand('SIM', 'com.demo', true), ['simctl', 'launch', 'SIM', 'com.demo'])
    assert.deepEqual(uninstallCommand('UDID', 'com.demo', false),
        ['devicectl', 'device', 'uninstall', 'app', '--device', 'UDID', 'com.demo'])
    assert.deepEqual(uninstallCommand('SIM', 'com.demo', true), ['simctl', 'uninstall', 'SIM', 'com.demo'])
})

/** The part of the worker that installs and removes apps, and the answer it gives to a message. */
async function worker(download) {
    const router = new WireRouter()
    const sent = new EventEmitter()
    const push = {send: ([, data]) => {
        const {typeUrl, value} = Envelope.fromBinary(data).message
        if (typeUrl.endsWith(TransactionDoneMessage.typeName)) {
            sent.emit('answer', TransactionDoneMessage.fromBinary(value))
        }
    }}
    await install.invoke({serial: 'SIM', isSimulator: true}, router, push, {download})
    return async(type, message) => {
        const answered = once(sent, 'answer', {signal: AbortSignal.timeout(10000)})
        router.handler()('tx', wireutil.pack(type, message))
        const [{success, data, body}] = await answered
        return [success, data, body && JSON.parse(body)]
    }
}

test('an installed app is named to the page, which can remove it again', async t => {
    const calls = await useFakeXcrun(t, `echo "$@" >> "$calls"\n[ "$4" != com.demo.stuck ] || { echo 'ERROR: The app is in use.' >&2; echo '  Details' >&2; exit 1; }`)
    const ask = await worker()

    assert.deepEqual(await ask(UninstallMessage, {packageName: 'com.demo'}), [true, 'success', undefined])
    assert.deepEqual(await ask(UninstallMessage, {packageName: 'com.demo.stuck'}), [false, 'The app is in use.', undefined])
    assert.deepEqual(await calls(), ['simctl uninstall SIM com.demo', 'simctl uninstall SIM com.demo.stuck'])
})

test('a device build is converted before a simulator gets it, and the page hears when it does not open', {
    skip: process.platform !== 'darwin' && 'unpacks and signs with macOS tools'
}, async t => {
    const calls = await useFakeXcrun(t, `case "$*" in
        'vtool -show'*) echo 'platform IOS minos 16.0 sdk 18.0' ;;
        lipo*) echo arm64 ;;
        'vtool -set'*) echo "$1 $2 $3" >> "$calls"; cp "$9" "$8" ;;
        'simctl install'*) echo "$1 $2 $3" >> "$calls" ;;
        'simctl launch'*) echo 'reason: Locked ("Unable to launch com.demo")' >&2; exit 1 ;;
    esac`)
    const folder = await tree(['Payload/Demo.app'])
    t.after(() => rm(folder, {recursive: true, force: true}))
    await copyFile('/usr/bin/true', join(folder, 'Payload/Demo.app/Demo'))
    await writeFile(join(folder, 'Payload/Demo.app/Info.plist'), `<plist version="1.0"><dict>
        <key>CFBundleIdentifier</key><string>com.demo</string><key>CFBundleExecutable</key><string>Demo</string>
    </dict></plist>`)
    const path = join(folder, 'app.ipa')
    execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', join(folder, 'Payload'), path])
    const ask = await worker(async() => ({path, cleanup: async() => {}}))

    const message = {href: '/s/blob/1/app.ipa', launch: false, isApi: false, manifest: '', installFlags: [], jwt: ''}
    assert.deepEqual(await ask(InstallMessage, message), [true, 'INSTALL_SUCCEEDED', {pkg: 'com.demo'}])
    assert.deepEqual(await calls(), ['vtool -set-build-version iossim', 'simctl install SIM'])
    assert.deepEqual(await ask(InstallMessage, {...message, launch: true}),
        [true, 'INSTALL_SUCCEEDED', {pkg: 'com.demo', launchError: 'The device is locked'}])
})

test('the page hears why an app was not opened, without the details of the tool', () => {
    const failed = text => reasonOf(new Error(`xcrun devicectl device process failed: ${text}`))
    assert.equal(failed('ERROR: The application failed to launch. (com.apple.dt.CoreDeviceError error 10002)\n' +
        '  NSLocalizedFailureReason = Unable to launch com.demo because the device was not, or could not be, unlocked.'),
    'The device is locked')
    assert.match(failed('ERROR: The application failed to launch.\n  its profile has not been explicitly trusted by the user'),
        /^The developer of this app is not trusted/)
    assert.equal(failed('ERROR: The connection was lost.\n  Domain = x'), 'The connection was lost.')
    assert.equal(failed('An error was encountered processing the command (domain=FBSOpenApplicationServiceErrorDomain, code=1):\n' +
        'Simulator device failed to launch com.demo.\n\tThe request was denied by service delegate (SBMainWorkspace).\n'),
    'The request was denied by service delegate (SBMainWorkspace).')
})

test('install failures map to the codes the UI shows', () => {
    assert.equal(installErrorCode(new Error('ERROR: The application could not be verified (ApplicationVerificationFailed)')),
        'INSTALL_ERROR_APP_SIGNING')
    assert.equal(installErrorCode(new Error('A valid provisioning profile for this executable was not found')),
        'INSTALL_ERROR_APP_SIGNING')
    assert.equal(installErrorCode(new Error('Demo.app was not built for the iOS Simulator')),
        'INSTALL_ERROR_APP_ARCHITECTURE')
    // simctl on Xcode 27 when a device .ipa is installed on a simulator
    assert.equal(installErrorCode(new Error('App installation failed: "Demo" Needs to Be Updated\n' +
        'The executable at "/x/Demo.app/Demo" does not contain code for any platform and CPU architecture combination ' +
        'that is runnable on this device. The executable has code for these platforms and architectures: [iOS, arm64]. ' +
        'This device can run code for these platforms: iOS-simulator')),
    'INSTALL_ERROR_APP_ARCHITECTURE')
    assert.equal(installErrorCode(new Error('No .app bundle found in the uploaded file')), 'INSTALL_ERROR_INVALID_PACKAGE')
    assert.equal(installErrorCode(new Error('device disconnected')), 'INSTALL_ERROR_UNKNOWN')
})

test('reads the build version a device build is converted with', () => {
    assert.deepEqual(parseBuildVersion(
        'Demo:\nLoad command 11\n      cmd LC_BUILD_VERSION\n  cmdsize 32\n platform IOS\n    minos 17.0\n      sdk 27.2\n   ntools 1\n'),
    {platform: 'IOS', minos: '17.0', sdk: '27.2'})
    assert.deepEqual(parseBuildVersion(
        'Old:\nLoad command 9\n      cmd LC_VERSION_MIN_IPHONEOS\n  cmdsize 16\n  version 9.0\n      sdk n/a\n'),
    {platform: 'IOS', minos: '9.0', sdk: '9.0'})
    assert.equal(parseBuildVersion(' platform TVOS\n    minos 18.0\n      sdk 27.3\n').platform, 'TVOS')
    // Simulator builds need no conversion
    assert.equal(parseBuildVersion(
        'Sim:\n      cmd LC_BUILD_VERSION\n  cmdsize 32\n platform IOSSIMULATOR\n    minos 17.0\n      sdk 27.2\n'), null)
})
