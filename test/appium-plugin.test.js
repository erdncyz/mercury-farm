import assert from 'node:assert/strict'
import test from 'node:test'
import {prepareRemoteAdb, remoteAdbSerial} from '../lib/appium-plugin/adb.js'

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
