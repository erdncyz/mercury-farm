import assert from 'node:assert/strict'
import test from 'node:test'
import {prepareRemoteAdb, remoteAdbSerial, RemoteSessions, sessionIdOf} from '../lib/appium-plugin/adb.js'

const android = (udid, extra = {}) => [{alwaysMatch: {platformName: 'Android', 'appium:udid': udid, ...extra}, firstMatch: [{}]}]

function fakeAdb(states) {
    const calls = []
    const run = async args => {
        calls.push(args.join(' '))
        return args.includes('get-state') ? states.shift() ?? 'device' : 'connected'
    }
    return {calls, run, wait: async() => {}}
}

test('only Android sessions on a Mercury remote ADB endpoint are prepared', () => {
    assert.equal(remoteAdbSerial(android('farm.local:7401')), 'farm.local:7401')
    assert.equal(remoteAdbSerial([{firstMatch: [{platformName: 'android', udid: '[::1]:7401'}]}]), '[::1]:7401')
    assert.equal(remoteAdbSerial(android('R58M123')), null)
    assert.equal(remoteAdbSerial([{alwaysMatch: {platformName: 'iOS', 'appium:udid': 'farm.local:7401'}}]), null)
})

test('connects the endpoint and waits until ADB reports the device', async() => {
    const adb = fakeAdb(['offline', 'device'])
    assert.equal(await prepareRemoteAdb(android('farm.local:7401'), adb), 'farm.local:7401')
    assert.deepEqual(adb.calls, ['connect farm.local:7401', '-s farm.local:7401 get-state', '-s farm.local:7401 get-state'])
})

test('the unauthorized state of the key handshake is waited out', async() => {
    const adb = fakeAdb(['error: device unauthorized.', 'device'])
    assert.equal(await prepareRemoteAdb(android('farm.local:7401'), adb), 'farm.local:7401')
})

test('a rejected host key is reported instead of starting UiAutomator2', async() => {
    const adb = fakeAdb(Array(100).fill('error: device unauthorized.'))
    await assert.rejects(prepareRemoteAdb(android('farm.local:7401'), {...adb, readyTimeoutMs: 0}), /ADB key of the Appium host/)
})

test('an endpoint that never becomes ready is reconnected once, then fails', async() => {
    const adb = fakeAdb(Array(100).fill('offline'))
    await assert.rejects(prepareRemoteAdb(android('farm.local:7401'), {...adb, readyTimeoutMs: 0}), /did not become ready: offline/)
    assert.deepEqual(adb.calls.filter(call => !call.includes('get-state')),
        ['connect farm.local:7401', 'disconnect farm.local:7401', 'connect farm.local:7401', 'disconnect farm.local:7401'])
})

test('a session id is read from W3C and legacy createSession results', () => {
    assert.equal(sessionIdOf({value: ['abc', {}]}), 'abc')
    assert.equal(sessionIdOf(['abc', {}]), 'abc')
    assert.equal(sessionIdOf({protocol: 'W3C', error: new Error('no SDK')}), null)
})

function remoteSessions({prepare = async() => 'farm.local:7401'} = {}) {
    const released = []
    const sessions = new RemoteSessions({prepare, release: async serial => released.push(serial), wait: async() => {}})
    return {released, sessions, start: next => sessions.start(android('farm.local:7401'), next)}
}

test('the endpoint is disconnected when the driver starts no session', async() => {
    for (const next of [
        async() => ({protocol: 'W3C', error: new Error('Neither ANDROID_HOME nor ANDROID_SDK_ROOT')}),
        async() => { throw new Error('driver crashed') }
    ]) {
        const {released, start} = remoteSessions()
        await start(next).catch(() => {})
        assert.deepEqual(released, ['farm.local:7401'])
    }
})

test('a started session keeps its endpoint until it ends', async() => {
    const {released, sessions, start} = remoteSessions()
    const {serial, id} = await start(async() => ({value: ['s1', {}]}))
    assert.equal(serial, 'farm.local:7401')
    assert.equal(id, 's1')
    assert.deepEqual(released, [])
    assert.equal(await sessions.end('s1'), 'farm.local:7401')
    assert.equal(await sessions.end('s1'), null, 'a session ends once')
    assert.deepEqual(released, ['farm.local:7401'])
})

test('a session on the device of an older one keeps the connection when the older one ends', async() => {
    const {released, sessions, start} = remoteSessions()
    await start(async() => ({value: ['s1', {}]}))
    await start(async() => {
        // The driver ends the older session as soon as the new one wants its device.
        assert.equal(await sessions.end('s1'), null)
        return {value: ['s2', {}]}
    })
    assert.deepEqual(released, [])
    await start(async() => { throw new Error('a third session that fails') }).catch(() => {})
    assert.deepEqual(released, [])
    assert.equal(await sessions.end('s2'), 'farm.local:7401')
})

test('a session on a device that is just being disconnected connects it afterwards', async() => {
    const steps = []
    const {promise: disconnected, resolve: disconnect} = Promise.withResolvers()
    const sessions = new RemoteSessions({
        prepare: async args => {
            steps.push('connect')
            return remoteAdbSerial(args)
        },
        release: async() => {
            await disconnected
            steps.push('disconnected')
        }
    })
    await sessions.start(android('10.0.0.5:7401'), async() => ['first', {}])
    const ended = sessions.end('first')
    const started = sessions.start(android('10.0.0.5:7401'), async() => ['second', {}])
    await new Promise(setImmediate)
    disconnect()
    assert.equal(await ended, '10.0.0.5:7401')
    assert.equal((await started).id, 'second')
    assert.deepEqual(steps, ['connect', 'disconnected', 'connect'])
})

test('a session on a device of the Appium host itself disconnects nothing', async() => {
    const {released, sessions} = remoteSessions({prepare: async() => null})
    await sessions.start(android('R58M123'), async() => ({value: ['s1', {}]}))
    assert.equal(await sessions.end('s1'), null)
    assert.deepEqual(released, [])
})

test('a session that Appium ends itself keeps the connection until its driver has cleaned up', async() => {
    const driver = {sessionId: 's1'}
    let waits = 0
    const sessions = new RemoteSessions({wait: async() => {
        driver.sessionId = ++waits < 3 ? 's1' : null
    }})
    await sessions.whenCleanedUp(driver)
    assert.equal(waits, 3)

    await sessions.whenCleanedUp({sessionId: 'a driver that hangs'}, 5)
    assert.equal(waits, 8)
})
