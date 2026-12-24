import assert from 'node:assert/strict'
import test from 'node:test'
import {NoGroupError} from '../lib/util/grouputil.js'
import {authorizeIosScreen, trackIosViewers} from '../lib/units/ios-device/plugins/screen/authorize-screen.js'

function options(overrides = {}) {
    return {
        group: {get: async() => ({email: 'viewer@example.invalid'}), isAutomation: () => false},
        email: 'viewer@example.invalid',
        startSession: async() => {},
        isOpen: () => true,
        ...overrides
    }
}

test('starts an owned screen without an artificial startup delay', async() => {
    let started = 0
    let waits = 0
    assert.equal(await authorizeIosScreen(options({
        startSession: async() => { started += 1 },
        wait: async() => { waits += 1 }
    })), true)
    assert.equal(started, 1)
    assert.equal(waits, 0)
})

test('waits for ownership to arrive before starting XCTest', async() => {
    let owned = false
    const events = []
    assert.equal(await authorizeIosScreen(options({
        group: {get: async() => {
            if (!owned) throw new NoGroupError()
            return {email: 'viewer@example.invalid'}
        }, isAutomation: () => false},
        wait: async(ms) => { events.push(ms); owned = true },
        startSession: async() => { events.push('session') }
    })), true)
    assert.deepEqual(events, [500, 'session'])
})

test('bounds ownership recovery and does not start a session for an unclaimed device', async() => {
    let waits = 0
    let started = false
    await assert.rejects(authorizeIosScreen(options({
        group: {get: async() => { throw new NoGroupError() }, isAutomation: () => false},
        wait: async() => { waits += 1 },
        startSession: async() => { started = true }
    })), NoGroupError)
    assert.equal(waits, 6)
    assert.equal(started, false)
})

test('a different owner is a permanent authorization failure without retries', async() => {
    await assert.rejects(authorizeIosScreen(options({
        email: 'other@example.invalid',
        wait: async() => assert.fail('must not retry unauthorized access'),
        startSession: async() => assert.fail('must not start unauthorized sessions')
    })), error => error.code === 1008)
})

test('allows read-only automation observation without changing ownership', async() => {
    assert.equal(await authorizeIosScreen(options({
        email: 'other@example.invalid',
        group: {get: async() => ({email: 'owner@example.invalid'}), isAutomation: () => true}
    })), true)
})

test('cancels ownership waiting when the viewer disconnects', async() => {
    let open = true
    assert.equal(await authorizeIosScreen(options({
        group: {get: async() => { throw new NoGroupError() }, isAutomation: () => false},
        isOpen: () => open,
        wait: async() => { open = false },
        startSession: async() => assert.fail('disconnected viewer must not start XCTest')
    })), false)
})

test('does not authenticate a socket closed while XCTest was starting', async() => {
    let open = true
    assert.equal(await authorizeIosScreen(options({
        isOpen: () => open,
        startSession: async() => { open = false }
    })), false)
})

test('rechecks ownership after session startup', async() => {
    let owned = true
    await assert.rejects(authorizeIosScreen(options({
        group: {get: async() => ({email: owned ? 'viewer@example.invalid' : 'new-owner@example.invalid'}),
            isAutomation: () => false},
        startSession: async() => { owned = false }
    })), error => error.code === 1008)
})

test('closing an automation viewer never stops Appium even after group release', () => {
    let automation = true
    const add = trackIosViewers({isAutomation: () => automation}, {sessionId: 'appium'})
    const leave = add()
    automation = false
    assert.equal(leave()(), false)
})

test('closing the control page never stops the session of a running Inspector', () => {
    const options = {automating: false}
    const add = trackIosViewers({isAutomation: () => false}, {sessionId: 'shared'}, options)
    const leaveBefore = add()
    options.automating = true
    assert.equal(leaveBefore()(), false)
    const leaveAfter = add()
    options.automating = false
    assert.equal(leaveAfter()(), true, 'the page controls the device by itself again')
})

test('only the last manual viewer can stop the same session after async cleanup', () => {
    const client = {sessionId: 'manual'}
    const add = trackIosViewers({isAutomation: () => false}, client)
    const first = add()
    const second = add()
    const stopFirst = first()
    assert.equal(stopFirst(), false)
    const stopSecond = second()
    assert.equal(stopFirst(), false)
    assert.equal(stopSecond(), true)
    const third = add()
    assert.equal(stopSecond(), false)
    const stopThird = third()
    assert.equal(stopThird(), true)
    assert.equal(stopSecond(), false)
    client.sessionId = 'another-session'
    assert.equal(stopThird(), false)
})
