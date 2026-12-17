import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import test from 'node:test'
import connect from '../lib/units/device/plugins/connect.js'
import {WireRouter} from '../lib/wire/router.js'
import {AdbKeysUpdatedMessage} from '../lib/wire/wire.js'

async function bridge() {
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
    await connect.invoke({serial: 'android', connectPort: 12019}, adb, router,
        {send: packet => sent.push(packet)}, group, {channel: 'solo'}, () => 'farm:12019', connector, {}, null)
    group.emit('join', {}, ['known'])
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
    await server.auth({fingerprint: 'known'})
    await server.auth({fingerprint: 'known'})
    assert.equal(sent.length, 0)
    await assert.rejects(server.auth({fingerprint: 'other'}), /Auth failed/)
    group.emit('autojoin', 'other', false)
    await server.auth({fingerprint: 'known'})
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
