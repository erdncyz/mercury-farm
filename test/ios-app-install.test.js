import assert from 'node:assert/strict'
import {mkdir, mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {
    findAppBundle,
    installCommand,
    installErrorCode,
    launchCommand,
    parseIosBuildVersion,
    uninstallCommand
} from '../lib/units/ios-device/plugins/util/app-install.js'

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

test('reads the iOS build version a device build is converted with', () => {
    assert.deepEqual(parseIosBuildVersion(
        'Demo:\nLoad command 11\n      cmd LC_BUILD_VERSION\n  cmdsize 32\n platform IOS\n    minos 17.0\n      sdk 27.2\n   ntools 1\n'),
    {minos: '17.0', sdk: '27.2'})
    assert.deepEqual(parseIosBuildVersion(
        'Old:\nLoad command 9\n      cmd LC_VERSION_MIN_IPHONEOS\n  cmdsize 16\n  version 9.0\n      sdk n/a\n'),
    {minos: '9.0', sdk: '9.0'})
    // Simulator builds need no conversion
    assert.equal(parseIosBuildVersion(
        'Sim:\n      cmd LC_BUILD_VERSION\n  cmdsize 32\n platform IOSSIMULATOR\n    minos 17.0\n      sdk 27.2\n'), null)
})
