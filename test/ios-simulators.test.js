import assert from 'node:assert/strict'
import test from 'node:test'
import {isFoldableDeviceType, parseRuntime, parseSimulatorList} from '../lib/units/ios-device/plugins/util/simulator.js'

test('parses simctl devices: iOS only, version from the runtime, the Duo as foldable', () => {
    const json = JSON.stringify({devices: {
        'com.apple.CoreSimulator.SimRuntime.iOS-27-2': [
            {udid: 'DUO', name: 'iPhone Duo', state: 'Shutdown', isAvailable: true,
                deviceTypeIdentifier: 'com.apple.CoreSimulator.SimDeviceType.iPhone-Duo'},
            {udid: 'GONE', name: 'iPhone 15', state: 'Shutdown', isAvailable: false}
        ],
        'com.apple.CoreSimulator.SimRuntime.watchOS-11-0': [{udid: 'W', name: 'Watch', state: 'Shutdown'}]
    }})
    assert.deepEqual(parseSimulatorList(json), [{
        udid: 'DUO', name: 'iPhone Duo', version: '27.2', state: 'Shutdown',
        deviceType: 'com.apple.CoreSimulator.SimDeviceType.iPhone-Duo', foldable: true
    }])
    assert.deepEqual(parseRuntime('com.apple.CoreSimulator.SimRuntime.iOS-26-5'), {platform: 'iOS', version: '26.5'})
    assert.deepEqual(parseRuntime('com.apple.CoreSimulator.SimRuntime.iOS-27-2-iPhone19-4'), {platform: 'iOS', version: '27.2'})
    assert.equal(isFoldableDeviceType('com.apple.CoreSimulator.SimDeviceType.iPhone-17'), false)
})
