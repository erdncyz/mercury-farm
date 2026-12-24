import assert from 'node:assert/strict'
import test from 'node:test'
import {findSimulator, isFoldableDeviceType, parseRuntime, parseSimulatorList, waitForBoot} from '../lib/units/ios-device/plugins/util/simulator.js'
import {useFakeXcrun} from './fakes/simulator.js'

test('a simulator is waited for until its start is over', async(t) => {
    const calls = await useFakeXcrun(t,
        'echo "$@" >> "$calls"; [ "$3" = SIM ] || { echo "Invalid device" >&2; exit 148; }; sleep 0.3; echo over >> "$calls"')
    const listeners = process.listenerCount('exit')
    const waiting = waitForBoot('SIM')
    assert.equal(process.listenerCount('exit'), listeners + 1, 'the command must not outlive its worker')
    await waiting
    assert.deepEqual(await calls(), ['simctl bootstatus SIM', 'over'])
    await assert.rejects(waitForBoot('GONE'), /Invalid device/)
    assert.equal(process.listenerCount('exit'), listeners)
})

test('the name of a simulator is known before anything is done with it, or its worker starts again', async(t) => {
    const json = JSON.stringify({devices: {'com.apple.CoreSimulator.SimRuntime.iOS-26-5': [{udid: 'SIM', name: 'My iPhone'}]}})
    await useFakeXcrun(t, `[ ! -e "$calls-broken" ] || exit 1; : > "$calls-broken"; echo '${json}'`)
    const {name, platform, version} = await findSimulator('SIM')
    assert.deepEqual([name, platform, version], ['My iPhone', 'iOS', '26.5'])
    await assert.rejects(findSimulator('SIM'), /xcrun simctl list failed/)
})

test('parses simctl devices: iOS and tvOS, version from the runtime, the Duo as foldable', () => {
    const json = JSON.stringify({devices: {
        'com.apple.CoreSimulator.SimRuntime.iOS-27-2': [
            {udid: 'DUO', name: 'iPhone Duo', state: 'Shutdown', isAvailable: true,
                deviceTypeIdentifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-Duo'},
            {udid: 'GONE', name: 'iPhone 15', state: 'Shutdown', isAvailable: false}
        ],
        'com.apple.CoreSimulator.SimRuntime.watchOS-11-0': [{udid: 'W', name: 'Watch', state: 'Shutdown'}],
        'com.apple.CoreSimulator.SimRuntime.tvOS-27-2': [
            {udid: 'TV', name: 'Apple TV 4K (3rd generation)', state: 'Booted', isAvailable: true,
                deviceTypeIdentifier: 'com.apple.CoreSimulator.SimDeviceType.Apple-TV-4K-3rd-generation-4K'}
        ]
    }})
    assert.deepEqual(parseSimulatorList(json), [{
        udid: 'DUO', name: 'iPhone Duo', platform: 'iOS', version: '27.2', state: 'Shutdown',
        deviceType: 'com.apple.CoreSimulator.SimDeviceType.iPhone-Duo', foldable: true
    }, {
        udid: 'TV', name: 'Apple TV 4K (3rd generation)', platform: 'tvOS', version: '27.2', state: 'Booted',
        deviceType: 'com.apple.CoreSimulator.SimDeviceType.Apple-TV-4K-3rd-generation-4K', foldable: false
    }])
    assert.deepEqual(parseRuntime('com.apple.CoreSimulator.SimRuntime.iOS-26-5'), {platform: 'iOS', version: '26.5'})
    assert.deepEqual(parseRuntime('com.apple.CoreSimulator.SimRuntime.iOS-27-2-iPhone19-4'), {platform: 'iOS', version: '27.2'})
    assert.equal(isFoldableDeviceType('com.apple.CoreSimulator.SimDeviceType.iPhone-17'), false)
})
