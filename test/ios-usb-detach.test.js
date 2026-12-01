import assert from 'node:assert/strict'
import test from 'node:test'
import {createUsbDetachGuard} from '../lib/units/ios-provider/usb-detach-guard.js'

test('keeps the worker and relays during a brief USB re-enumeration', t => {
    t.mock.timers.enable({apis: ['setTimeout']})
    const removed = []
    const guard = createUsbDetachGuard(udid => removed.push(udid))

    guard.detached('iphone')
    t.mock.timers.tick(2000)
    assert.equal(guard.attached('iphone'), true)
    t.mock.timers.tick(5000)

    assert.deepEqual(removed, [])
    guard.stop()
})

test('removes a device once when it remains disconnected', t => {
    t.mock.timers.enable({apis: ['setTimeout']})
    const removed = []
    const guard = createUsbDetachGuard(udid => removed.push(udid))

    guard.detached('iphone')
    t.mock.timers.tick(2000)
    guard.detached('iphone')
    t.mock.timers.tick(1000)

    assert.deepEqual(removed, ['iphone'])
    assert.equal(guard.attached('iphone'), false)
    guard.stop()
})

test('tracks physical devices independently and cancels timers on shutdown', t => {
    t.mock.timers.enable({apis: ['setTimeout']})
    const removed = []
    const guard = createUsbDetachGuard(udid => removed.push(udid))

    guard.detached('iphone')
    guard.detached('ipad')
    guard.attached('iphone')
    t.mock.timers.tick(3000)
    assert.deepEqual(removed, ['ipad'])

    guard.detached('iphone')
    guard.stop()
    t.mock.timers.tick(3000)
    assert.deepEqual(removed, ['ipad'])
})
