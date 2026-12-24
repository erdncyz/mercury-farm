import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import test from 'node:test'
import {setTimeout as sleep} from 'node:timers/promises'
import {promisify} from 'node:util'
import * as wire from '../lib/wire/wire.js'
import {startFakeAdb} from './fakes/adb.js'
import {startBench} from './fakes/mercury.js'

const PHONE = 'R58N12ABCDE'

/**
 * A provider with one phone. If a worker cannot reach the ADB server it starts a real one, which takes the USB
 * devices of this computer away from the ADB server that uses them: here it finds no adb.
 */
const startProvider = async(t, {state = 'device', beforeList, env} = {}) => {
    const adb = await startFakeAdb({devices: new Map([[PHONE, state]]), beforeList})
    const bench = await startBench({
        command: ['provider', '--name', 'desk', '--adb-port', String(adb.port)], env: {...env, PATH: '/nowhere'}
    })
    t.after(async() => {
        await bench.stop('SIGTERM')
        adb.close()
    })
    return {adb, bench}
}

/** A provider whose time passes `speed` times as fast, and a Mercury that answers it only while `isListening`. */
const startFastProvider = async(t, {state, speed, isListening = true}) => {
    const {adb, bench} = await startProvider(t, {
        state, env: {CLOCK_SPEED: String(speed), NODE_OPTIONS: `--import=${new URL('./fakes/fast-clock.js', import.meta.url)}`}
    })

    const mercury = {isListening}
    bench.onMessage = ({type, body}) => {
        if (type === wire.DeviceIntroductionMessage && mercury.isListening) {
            bench.send(body.provider.channel, wire.DeviceRegisteredMessage, {serial: PHONE})
        }
    }
    const count = text => bench.log().split(text).length - 1
    return {
        adb, bench, mercury, count,
        said: async(text, times = 1) => {
            for (const end = Date.now() + 20_000; count(text) < times;) {
                assert.ok(Date.now() < end, `Not said ${times} time(s): ${text}\n${bench.log()}`)
                await sleep(10)
            }
        }
    }
}

test('a device that restarts is not ready before its new worker is', async t => {
    const {adb, bench} = await startProvider(t)
    const workers = () => bench.log().split('Spawning device process').length - 1

    const {provider, status} = await bench.next(wire.DeviceIntroductionMessage)
    assert.equal(status, wire.DeviceStatus.ONLINE)
    await bench.send(provider.channel, wire.DeviceRegisteredMessage, {serial: PHONE})

    adb.devices.set(PHONE, 'offline')
    await bench.next(wire.DeviceAbsentMessage)
    const before = workers()
    // The worker has no real phone here, and may have been introduced again after it failed.
    bench.received.length = 0

    // Mercury takes a device that is introduced for one that is not ready, which holds up the worker until then.
    adb.devices.set(PHONE, 'device')
    const again = await bench.next(wire.DeviceIntroductionMessage)
    assert.deepEqual([again.serial, again.status], [PHONE, wire.DeviceStatus.ONLINE])
    assert.equal(workers(), before)
})

test('a device that goes offline while its worker waits for the next start gets none', async t => {
    let beforeList = async() => {}
    const {adb, bench} = await startProvider(t, {beforeList: () => beforeList()})
    const count = text => bench.log().split(text).length - 1

    const {provider} = await bench.next(wire.DeviceIntroductionMessage)
    await bench.send(provider.channel, wire.DeviceRegisteredMessage, {serial: PHONE})

    // Without a real phone the worker fails again and again, with a pause of two seconds before each start.
    // ADB says in such a pause that the phone is offline.
    beforeList = async() => {
        const failures = count('Restarting process')
        while (count('Restarting process') === failures) {
            await sleep(20)
        }
    }
    adb.devices.set(PHONE, 'offline')
    await bench.next(wire.DeviceAbsentMessage)
    beforeList = async() => {}

    const workers = count('Spawning device process')
    await sleep(2500)
    assert.equal(count('Spawning device process'), workers)
    assert.equal(count('Trying to start device again'), 0)
})

test('a phone whose user allows this computer while Mercury is silent does not end the provider', async t => {
    const {adb, bench, mercury, said} = await startFastProvider(t, {state: 'unauthorized', speed: 20, isListening: false})
    await bench.next(wire.DeviceIntroductionMessage)
    adb.devices.set(PHONE, 'device')
    await bench.next(wire.DeviceIntroductionMessage, ({status}) => status === wire.DeviceStatus.ONLINE)
    // Both registrations run into their time limit of ten seconds.
    assert.equal(await Promise.race([bench.ended.then(() => 'ended'), sleep(1500, 'still there')]), 'still there', bench.log())

    mercury.isListening = true
    await said('Spawning device process')
})

test('a phone that is plugged in again keeps its new worker', async t => {
    const {adb, mercury, count, said} = await startFastProvider(t, {speed: 20, isListening: false})
    await said('Trying to register device again')
    mercury.isListening = true
    adb.devices.delete(PHONE)
    await said('Removed process')
    adb.devices.set(PHONE, 'device')
    await said('Spawning device process')
    // The try that was waiting when the phone was unplugged would go on now.
    await sleep(700)
    assert.equal(count('Gracefully killing process'), 0)
})

test('a worker that hangs while it starts gives way to a new one', async t => {
    const {bench, said} = await startFastProvider(t, {speed: 100})
    await said('Spawned process')
    const {stdout: worker} = await promisify(execFile)('pgrep', ['-P', String(bench.pid)])
    process.kill(Number(worker), 'SIGSTOP')
    await said('Restarting stuck worker')
    const before = bench.log().split('Restarting stuck worker')[0].split('Spawned process').length - 1
    await said('Spawned process', before + 1)
})
