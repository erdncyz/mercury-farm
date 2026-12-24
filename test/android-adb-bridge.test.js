import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import test from 'node:test'
import connect, {trustedAdbKeys} from '../lib/units/device/plugins/connect.js'
import {WireRouter} from '../lib/wire/router.js'
import {AdbKeysUpdatedMessage} from '../lib/wire/wire.js'

/** A key as a connection gives it. Its numbers do not matter here. */
const key = fingerprint => ({fingerprint, n: {toString: () => 'c5', bitLength: () => 8}, e: 3})

async function bridge({trustedAdbKeys: trusted = '', keys = ['known']} = {}) {
    const group = Object.assign(new EventEmitter(), {get: async() => ({group: 'reserved'})})
    const router = new WireRouter()
    const server = Object.assign(new EventEmitter(), {
        listen() {}, end() {}, close() { this.emit('close') }
    })
    const adb = {createTcpUsbBridge(serial, {auth}) {
        server.auth = auth
        return server
    }}
    const sent = []
    const connector = {init({handlers}) { this.handlers = handlers }, stop() {}}
    await connect.invoke({serial: 'android', connectPort: 12019, trustedAdbKeys: trusted}, adb, router,
        {send: ([channel, data]) => channel === 'solo' && sent.push(data)}, group, {channel: 'solo'}, () => 'farm:12019', connector, {}, null)
    group.emit('join', {}, keys)
    return {handlers: connector.handlers, group, server, router, sent}
}

test('Android bridge waits for listening and keeps reservation auth across reconnects', async() => {
    const {handlers, group, server, router, sent} = await bridge()
    let ready = false
    const started = handlers.start().then(url => {
        ready = true
        return url
    })
    await Promise.resolve()
    assert.equal(ready, false)
    server.emit('listening')
    assert.equal(await started, 'farm:12019')
    await server.auth(key('known'))
    await server.auth(key('known'))
    assert.equal(sent.length, 0)
    await assert.rejects(server.auth(key('other')), /Auth failed/)
    group.emit('autojoin', 'other', false)
    await server.auth(key('known'))
    assert.equal(sent.length, 1)
    assert.equal(router.emitter.listeners(AdbKeysUpdatedMessage.typeName).length, 1)
    await handlers.stop()
})

test('Android bridge reports a bind failure instead of returning a dead endpoint', async() => {
    const {handlers, server} = await bridge()
    const started = handlers.start()
    server.emit('error', new Error('EADDRINUSE'))
    await assert.rejects(started, /EADDRINUSE/)
    await handlers.stop()
})

test('trusted ADB keys are parsed from a comma-separated fingerprint list', () => {
    assert.deepEqual([...trustedAdbKeys(' AA:bb ,, cc:dd ')], ['aa:bb', 'cc:dd'])
    assert.equal(trustedAdbKeys('').size, 0)
    assert.equal(trustedAdbKeys(undefined).size, 0)
})

test('the Mercury host key is accepted only while the device is reserved', async() => {
    const {handlers, group, server, sent} = await bridge({trustedAdbKeys: '3F:56', keys: ['user-key']})
    const started = handlers.start()
    server.emit('listening')
    await started
    // Reserved by a user whose own keys do not include the host key.
    await server.auth(key('3f:56'))
    assert.equal(sent.length, 0)
    await assert.rejects(server.auth(key('stranger')), /Auth failed/)
    group.emit('leave')
    await assert.rejects(server.auth(key('3f:56')), /Auth failed/)
    group.emit('join', {}, [])
    await server.auth(key('3f:56'))
    await handlers.stop()
})
