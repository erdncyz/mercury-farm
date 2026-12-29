import assert from 'node:assert/strict'
import {test} from 'node:test'
import {setTimeout as sleep} from 'node:timers/promises'

import heartbeat from '../lib/units/base-device/plugins/heartbeat.js'
import lifecycle from '../lib/util/lifecycle.js'
import TTLSet from '../lib/util/ttlset.js'
import {WireRouter} from '../lib/wire/router.js'
import wireutil from '../lib/wire/util.js'
import * as wire from '../lib/wire/wire.js'
import {startFakeAdb} from './fakes/adb.js'
import {startBench} from './fakes/mercury.js'

test('a device that falls silent leaves the list while others go on', t => {
    t.mock.timers.enable({apis: ['setTimeout', 'Date']})
    const devices = new TTLSet(30_000)
    const gone = []
    devices.on('drop', serial => gone.push(serial))
    const hear = (...serials) => serials.forEach(serial => devices.bump(serial, Date.now()))

    hear('phone', 'tv', 'tablet')
    for (let beats = 0; beats < 6; beats++) {
        t.mock.timers.tick(10_000)
        hear('tablet', 'phone')
    }
    assert.deepEqual(gone, ['tv'])

    t.mock.timers.tick(20_000)
    hear('tablet')
    t.mock.timers.tick(20_000)
    assert.deepEqual(gone, ['tv', 'phone'])
    t.mock.timers.tick(20_000)
    assert.deepEqual(gone, ['tv', 'phone', 'tablet'])
    devices.stop()
})

test('a device is reported lost once it is silent, but not after it said goodbye', async() => {
    const farm = await startBench({command: ['reaper', '--heartbeat-timeout', '1000'], upload: null})
    const status = wire.DeviceStatus.ONLINE
    const provider = {channel: 'desk', name: 'desk'}
    const tell = (type, serial) => farm.send(wireutil.global, type, {serial, status, provider})
    // It was there when Mercury ended, and is not any more.
    const known = JSON.stringify({devices: ['unplugged']})
    farm.onMessage = ({type, reply}) => {
        if (type === wire.GetPresentDevices) {
            farm.send(reply, wire.TransactionDoneMessage, {source: 'farm', seq: 0, success: true, data: 'success', body: known})
        }
    }
    try {
        await farm.next(wire.GetPresentDevices)
        await sleep(200)
        await tell(wire.DeviceIntroductionMessage, 'phone')
        await tell(wire.DeviceIosIntroductionMessage, 'iphone')
        await tell(wire.DeviceHeartbeatMessage, 'tv')
        for (const device of ['phone', 'iphone', 'tv']) {
            assert.equal((await farm.next(wire.DevicePresentMessage)).serial, device)
        }

        await tell(wire.DeviceAbsentMessage, 'iphone')
        for (let beats = 0; beats < 8; beats++) {
            await tell(wire.DeviceHeartbeatMessage, 'phone')
            await sleep(200)
        }
        const lost = farm.received.filter(({type}) => type === wire.DeviceAbsentMessage).map(({body}) => body.serial)
        assert.deepEqual(lost, ['unplugged', 'tv'])
    }
    finally {
        await farm.stop()
    }
})

test('a device that Mercury has forgotten meanwhile starts again, the others go on', async t => {
    const ended = t.mock.method(lifecycle, 'fatal', () => {})
    const router = new WireRouter()
    t.mock.timers.enable({apis: ['setTimeout']})
    await heartbeat.invoke({serial: 'phone', heartbeatInterval: 1000}, {send() {}}, router)

    router.handler()(wireutil.global, wireutil.pack(wire.DeleteDevice, {serial: 'tv'}))
    assert.equal(ended.mock.callCount(), 0)
    router.handler()(wireutil.global, wireutil.pack(wire.DeleteDevice, {serial: 'phone'}))
    assert.equal(ended.mock.callCount(), 1)
})

const provide = async devices => {
    const adb = await startFakeAdb({devices: new Map(Object.entries(devices))})
    const farm = await startBench({
        command: ['provider', '--name', 'desk', '--adb-host', adb.host, '--adb-port', adb.port, '--heartbeat-interval', '100', '--public-ip', '127.0.0.1'],
        env: {SECRET: 'secret'}
    })
    return {adb, farm}
}

test('a phone stays on the list while it asks its user for permission', async() => {
    const {adb, farm} = await provide({phone: 'offline'})
    try {
        assert.equal((await farm.next(wire.DeviceIntroductionMessage)).status, wire.DeviceStatus.OFFLINE)
        await farm.next(wire.DeviceHeartbeatMessage)

        adb.devices.set('phone', 'unauthorized')
        assert.equal((await farm.next(wire.DeviceStatusMessage)).status, wire.DeviceStatus.UNAUTHORIZED)
        await farm.next(wire.DeviceHeartbeatMessage)

        adb.devices.delete('phone')
        assert.equal((await farm.next(wire.DeviceAbsentMessage)).serial, 'phone')
        farm.received.length = 0
        await sleep(500)
        assert.deepEqual(farm.received, [])
    }
    finally {
        await farm.stop()
        await adb.close()
    }
})

test('a phone is introduced again when its worker has ended', async() => {
    // The worker does not get far: this ADB knows no more than the names of its devices.
    const {adb, farm} = await provide({phone: 'device'})
    try {
        const {serial, provider} = await farm.next(wire.DeviceIntroductionMessage)
        await farm.send(provider.channel, wire.DeviceRegisteredMessage, {serial})
        await farm.next(wire.DeviceLogMessage, ({message}) => message === 'Device worker failed: Exit code "1"')
        assert.equal((await farm.next(wire.DeviceIntroductionMessage)).serial, 'phone')
    }
    finally {
        await farm.stop()
        await adb.close()
    }
})

test('the worker of a phone that was unplugged is not reported as failed, nor started again', async() => {
    const {adb, farm} = await provide({phone: 'device'})
    try {
        const {serial, provider} = await farm.next(wire.DeviceIntroductionMessage)
        await farm.send(provider.channel, wire.DeviceRegisteredMessage, {serial})
        adb.devices.delete('phone')
        assert.equal((await farm.next(wire.DeviceAbsentMessage)).serial, 'phone')
        farm.received.length = 0
        await sleep(2500)
        assert.deepEqual(farm.received, [])
        assert.match(farm.log(), /worker of "phone" has ended because the device is not connected any more/)
        assert.doesNotMatch(farm.log(), / ERR\/|Restarting process/)
    }
    finally {
        await farm.stop()
        await adb.close()
    }
})

test('the farm hears that the devices of a provider are gone when it ends', async() => {
    const {adb, farm} = await provide({phone: 'unauthorized', tablet: 'offline'})
    try {
        await farm.next(wire.DeviceIntroductionMessage)
        await farm.next(wire.DeviceIntroductionMessage)
        process.kill(farm.pid, 'SIGTERM')
        const gone = [await farm.next(wire.DeviceAbsentMessage), await farm.next(wire.DeviceAbsentMessage)]
        assert.deepEqual(gone.map(({serial}) => serial).sort(), ['phone', 'tablet'])
        assert.deepEqual(await farm.ended, [0, null])
    }
    finally {
        await farm.stop()
        await adb.close()
    }
})
