import assert from 'node:assert/strict'
import {mkdtemp, rm} from 'node:fs/promises'
import net from 'node:net'
import {once} from 'node:events'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import * as usbmux from '@irdk/usbmux'
import {createUsbDetachGuard} from '../lib/units/ios-provider/usb-detach-guard.js'
import {createRelayStopper, openPort} from '../lib/units/ios-provider/redirect-ports.js'
import {watchUsbmux} from '../lib/units/ios-provider/usbmux-listener.js'
import {EventEmitter} from 'node:events'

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

test('stops a relay whose disconnected client socket was never read', async() => {
    // Like a usbmux relay whose device tunnel failed: the client socket is never read.
    const server = net.createServer(() => {})
    await new Promise(r => server.listen(0, '127.0.0.1', r))
    const stop = createRelayStopper(server, () => server.close(), 'test relay', 10_000)

    const client = net.connect(server.address().port, '127.0.0.1')
    await once(client, 'connect')
    client.write('GET /status HTTP/1.1\r\n\r\n')
    await new Promise(r => setTimeout(r, 50))
    // The worker that owned this connection crashed.
    client.destroy()
    await once(client, 'close')
    await new Promise(r => setTimeout(r, 50))

    const startedAt = Date.now()
    await stop()
    assert.ok(Date.now() - startedAt < 1000)
    assert.equal(server.listening, false)
})

test('relay stop settles after its timeout when the server never closes', async() => {
    const server = net.createServer()
    await new Promise(r => server.listen(0, '127.0.0.1', r))
    const stop = createRelayStopper(server, () => {}, 'test relay', 30)

    await stop()
    await new Promise(r => server.close(r))
})

test('a relay that fails before it is ready releases its listen port', async() => {
    const probe = net.createServer()
    await new Promise(r => probe.listen(0, '127.0.0.1', r))
    const {port} = probe.address()
    await new Promise(r => probe.close(r))

    await assert.rejects(openPort(8100, port, 'missing-device', '/nonexistent/usbmuxd.sock'))

    const rebound = net.createServer()
    await new Promise((resolve, reject) => {
        rebound.once('error', reject)
        rebound.listen(port, resolve)
    })
    await new Promise(r => rebound.close(r))
})

function fakeUsbmux() {
    const listeners = []
    return {
        listeners,
        devices: {},
        createListener() {
            const listener = new EventEmitter()
            listener.destroy = () => listener.emit('close')
            listeners.push(listener)
            return listener
        }
    }
}

test('understands what usbmuxd says', {timeout: 10_000}, async t => {
    const send = (socket, content) => {
        const body = Buffer.from('<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" ' +
            `"http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>${content}</dict></plist>\n`)
        const head = Buffer.alloc(16)
        ;[head.length + body.length, 1, 8, 0].forEach((value, index) => head.writeUInt32LE(value, index * 4))
        socket.write(Buffer.concat([head, body]))
    }
    const sockets = []
    const usbmuxd = net.createServer(socket => sockets.push(socket) && socket.once('data', () => {
        send(socket, '<key>MessageType</key><string>Result</string><key>Number</key><integer>0</integer>')
        send(socket, '<key>DeviceID</key><integer>23</integer><key>MessageType</key><string>Attached</string><key>Properties</key><dict>' +
            '<key>ConnectionType</key><string>USB</string><key>DeviceID</key><integer>23</integer>' +
            '<key>SerialNumber</key><string>iphone</string></dict>')
    }))
    const {path} = usbmux.address
    const folder = await mkdtemp(join(tmpdir(), 'mercury-usbmuxd-'))
    usbmux.address.path = join(folder, 'socket')
    let watcher
    t.after(() => {
        usbmux.address.path = path
        watcher?.stop()
        usbmuxd.close()
        sockets.forEach(socket => socket.destroy())
        return rm(folder, {recursive: true, force: true})
    })
    await once(usbmuxd.listen(usbmux.address.path), 'listening')

    assert.equal(await new Promise(resolve => {
        watcher = watchUsbmux({usbmux, onAttach: resolve, onDetach() {}, log: {warn() {}}})
    }), 'iphone')
})

test('listens again after usbmuxd restarts and forgets devices it can no longer track', t => {
    t.mock.timers.enable({apis: ['setTimeout']})
    const usbmux = fakeUsbmux()
    const attached = []
    const log = {warn() {}}
    const watcher = watchUsbmux({usbmux, onAttach: udid => attached.push(udid), onDetach() {}, log})

    usbmux.devices.iphone = {SerialNumber: 'iphone'}
    usbmux.listeners[0].emit('error', new Error('ECONNRESET'))
    usbmux.listeners[0].emit('close')
    assert.deepEqual(usbmux.devices, {})
    assert.equal(usbmux.listeners.length, 1)

    t.mock.timers.tick(2000)
    assert.equal(usbmux.listeners.length, 2)
    usbmux.listeners[1].emit('attached', 'iphone')
    assert.deepEqual(attached, ['iphone'])

    watcher.stop()
    t.mock.timers.tick(10000)
    assert.equal(usbmux.listeners.length, 2)
})
