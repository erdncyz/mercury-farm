import assert from 'node:assert/strict'
import test from 'node:test'
import {createRemoteSession, prepareRemoteAdb, remoteAdbSerial, sessionIdOf} from '../lib/appium-plugin/adb.js'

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

test('the endpoint is disconnected when the driver starts no session', async() => {
    for (const next of [
        async() => ({protocol: 'W3C', error: new Error('Neither ANDROID_HOME nor ANDROID_SDK_ROOT')}),
        async() => { throw new Error('driver crashed') }
    ]) {
        const released = []
        const run = createRemoteSession(android('farm.local:7401'), next,
            {prepare: async() => 'farm.local:7401', release: async serial => released.push(serial)})
        await run.catch(() => {})
        assert.deepEqual(released, ['farm.local:7401'])
    }
})

test('a started session keeps its endpoint until the session is deleted', async() => {
    const released = []
    const {serial, id} = await createRemoteSession(android('farm.local:7401'), async() => ({value: ['s1', {}]}),
        {prepare: async() => 'farm.local:7401', release: async serial => released.push(serial)})
    assert.equal(serial, 'farm.local:7401')
    assert.equal(id, 's1')
    assert.deepEqual(released, [])
})
