import assert from 'node:assert/strict'
import test from 'node:test'
import DbClient from '../lib/db/index.js'
import {setDeviceConnectivity, setDevicePhoneState} from '../lib/db/models/all/model.js'
import readProperties from '../lib/units/device/support/properties.js'
import devutil from '../lib/util/devutil.js'
import wireutil from '../lib/wire/util.js'
import {DeviceIdentityMessage, DeviceDisplayMessage, Envelope} from '../lib/wire/wire.js'

const operatorOf = async properties => {
    const device = {getProperties: async() => properties, shell: async() => ({}), execOut: async() => ''}
    const util = await devutil.invoke({serial: 'device-1'}, properties, {getDevice: () => device})
    const identity = await util.makeIdentity()
    // What arrives on the other side of a message is what the page shows.
    const packed = wireutil.pack(DeviceIdentityMessage, {
        ...identity, abi: 'arm64-v8a', display: DeviceDisplayMessage.create({}), phone: {}
    })
    return DeviceIdentityMessage.fromBinary(Envelope.fromBinary(packed).message.value).operator
}

test('the carrier is the name of every SIM, and nothing without one', async() => {
    const identity = {'ro.product.model': 'Pixel', 'ro.product.manufacturer': 'Google', 'ro.build.version.release': '16', 'ro.build.version.sdk': '36'}
    assert.equal(await operatorOf({...identity, 'gsm.sim.operator.alpha': 'Turkcell'}), 'Turkcell')
    assert.equal(await operatorOf({...identity, 'gsm.sim.operator.alpha': 'Turkcell,Vodafone TR'}), 'Turkcell, Vodafone TR')
    assert.equal(await operatorOf({...identity, 'gsm.sim.operator.alpha': ',', 'gsm.operator.alpha': 'Turkcell,'}), 'Turkcell')
    assert.equal(await operatorOf({...identity, 'gsm.sim.operator.alpha': ','}), '')
    assert.equal(await operatorOf(identity), '')
})

test('a phone that says nothing about itself is not started, and the reason names the cause', async() => {
    const read = properties => readProperties.invoke({serial: 'device-1'}, {
        getDevice: () => ({getProperties: async() => properties, shell: async() => Promise.reject(new Error('closed'))})
    })
    await assert.rejects(async() => read({}), /may have been unplugged/)
    assert.equal((await read({'ro.build.version.sdk': '36'})).ram, -1)
})

test('the network type and the phone state do not erase each other', async() => {
    const updates = []
    DbClient.connection = {collection: () => ({updateOne: async(...update) => updates.push(update)})}
    await setDeviceConnectivity('device-1', {connected: true, type: 'WIFI', subtype: ''})
    await setDevicePhoneState('device-1', {state: 'in_service', manual: false, operator: 'Turkcell'})

    assert.deepEqual(updates.map(([query]) => query), [{serial: 'device-1'}, {serial: 'device-1'}])
    const fields = updates.map(([, {$set}]) => Object.keys($set))
    assert.ok(fields.flat().every(field => field.startsWith('network.')), 'never the whole object')
    assert.equal(new Set(fields.flat()).size, fields.flat().length)
})
