import assert from 'node:assert/strict'
import test from 'node:test'
import {setTimeout as sleep} from 'node:timers/promises'
import ADBObserver from '../lib/units/provider/ADBObserver.js'
import {startFakeAdb} from './fakes/adb.js'

const until = async(check, message) => {
    for (const end = Date.now() + 5000; Date.now() < end;) {
        if (check()) return
        await sleep(5)
    }
    assert.fail(message)
}

/** An observer that asks the devices all the time, and what it says about them. */
const watch = async(t, ...serials) => {
    const adb = await startFakeAdb({devices: new Map(serials.map(serial => [serial, 'device']))})
    const observer = new ADBObserver({host: adb.host, port: adb.port, intervalMs: 10, healthCheckIntervalMs: 20})
    observer.requestTimeoutMs = 60
    t.mock.method(console, 'log', () => {})

    const events = []
    for (const event of ['connect', 'update', 'disconnect', 'stuck']) {
        observer.on(event, ({serial}) => events.push(`${event} ${serial}`))
    }
    observer.on('error', () => {})
    t.after(async() => {
        observer.destroy()
        await adb.close()
    })
    observer.start()

    return {
        ...adb, events,
        said: (event, times = 1) => until(() => events.filter(said => said === event).length === times, `Not said: ${event}\n${events.join('\n')}`)
    }
}

test('a phone that hangs takes no other one with it', async t => {
    const {devices, hanging, events, said} = await watch(t, 'hanging', 'good')
    hanging.add('hanging')
    await said('stuck hanging')

    devices.set('new', 'device')
    await said('connect new')
    await sleep(400)
    assert.deepEqual(events, ['connect hanging', 'connect good', 'stuck hanging', 'connect new'])
})

test('a phone that answers again counts as connected again, because its worker is gone', async t => {
    const {hanging, said} = await watch(t, 'phone', 'other')
    hanging.add('phone')
    await said('stuck phone')
    hanging.delete('phone')
    await said('connect phone', 2)
})

test('the same goes for a phone that was offline before it answers again', async t => {
    const {devices, hanging, said} = await watch(t, 'phone')
    hanging.add('phone')
    await said('stuck phone')
    devices.set('phone', 'offline')
    await said('update phone')
    hanging.delete('phone')
    devices.set('phone', 'device')
    await said('connect phone', 2)
})
