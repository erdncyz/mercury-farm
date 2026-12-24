import assert from 'node:assert/strict'
import test from 'node:test'

import dbapi from '../lib/db/api.js'
import {deviceTypeOf} from '../lib/units/ios-device/plugins/info/index.js'
import {getModelName} from '../lib/units/ios-device/plugins/util/iosutil.js'
import {startFakeMongo} from './fakes/mongo.js'

test('maps current iPhone product identifiers to marketing names', () => {
    assert.equal(getModelName('iPhone18,1'), 'iPhone 17 Pro')
    assert.equal(getModelName('iPhone18,2'), 'iPhone 17 Pro Max')
    assert.equal(getModelName('iPhone18,3'), 'iPhone 17')
    assert.equal(getModelName('iPhone18,4'), 'iPhone Air')
    assert.equal(getModelName('iPhone18,5'), 'iPhone 17e')
})

test('keeps existing device database mappings', () => {
    assert.equal(getModelName('iPhone17,5'), 'iPhone 16e')
})

test('an Apple TV is called one', () => {
    assert.equal(getModelName('AppleTV14,1'), 'Apple TV 4K (3rd Gen)')
    assert.equal(getModelName('AppleTV6,2'), 'Apple TV 4K')
    assert.equal(getModelName('AppleTV1,1'), 'Apple TV')
})

test('returns null for an unknown product identifier so callers can use the device name', () => {
    assert.equal(getModelName('iPhone99,9'), null)
})

const infoOf = (ProductType, os = 'iOS 26.5') => ({os_version: os, extended: {device: {ProductType}}})

test('the hardware tells an iPad from an iPhone, not the name that somebody gave it', () => {
    assert.equal(deviceTypeOf(infoOf('iPad16,3'), 'Checkout tests'), 'iPad')
    assert.equal(deviceTypeOf(infoOf('iPad-Pro-11-inch-M4-8GB'), 'Checkout tests (Simulator)'), 'iPad')
    assert.equal(deviceTypeOf(infoOf('iPhone18,2'), 'iPad of nobody'), 'iPhone')
    assert.equal(deviceTypeOf(infoOf('AppleTV14,1', 'tvOS 26.5'), 'Living room'), 'Apple TV')
    // Nothing but the name is left when no tool could ask the device.
    assert.equal(deviceTypeOf(infoOf(null), 'iPad Air'), 'iPad')
    assert.equal(deviceTypeOf({os_version: 'iOS 0.0'}, 'Checkout tests'), 'iPhone')
})

const SERIAL = '6A768981-CDD7-4B14-97EA-FB210DA017CA'
// What the worker of a simulator says of it as soon as it runs. Its type follows in a message of its own.
const hello = name => ({
    serial: SERIAL,
    status: 3,
    provider: {channel: 'provider', name: 'mac', screenWsUrlPattern: 'wss://mercury.test/d/mac/1/'},
    ports: {screenPort: 1, connectPort: 2},
    options: {name, platform: 'iOS', sdk: '26.5', architecture: 'arm64'}
})

for (const typeFirst of [true, false]) {
    test(`a new device keeps its name when its type is stored at the same moment, ${typeFirst ? 'before' : 'after'} it`, async t => {
        const {devices: [device]} = startFakeMongo(t, {devices: [{serial: SERIAL, manufacturer: 'Apple'}]})
        const steps = [
            () => dbapi.setDeviceType(SERIAL, 'iPad'),
            () => dbapi.initializeIosDeviceState('mercury.test', hello('Checkout tests (Simulator)'))
        ]
        await Promise.all((typeFirst ? steps : steps.reverse()).map(step => step()))
        assert.equal(device.deviceType, 'iPad')
        assert.equal(device.model, 'Checkout tests (Simulator)')
        assert.equal(device.marketName, 'Checkout tests (Simulator)')
    })
}

test('a device that no tool could ask for its name goes by its type', async t => {
    const {devices: [device, android]} = startFakeMongo(t, {devices: [
        {serial: SERIAL, manufacturer: 'Apple'}, {serial: 'R5', manufacturer: 'SAMSUNG', model: 'R5'}
    ]})
    for (const name of [SERIAL, 'iOS Device 6A768981']) {
        await dbapi.initializeIosDeviceState('mercury.test', hello(name))
        await dbapi.setDeviceType(SERIAL, 'iPhone')
        assert.equal(device.model, 'iPhone')
        assert.equal(device.marketName, 'iPhone')
    }
    await dbapi.setDeviceType('R5', 'Phone')
    assert.deepEqual([android.deviceType, android.model], ['Phone', 'R5'])
})
