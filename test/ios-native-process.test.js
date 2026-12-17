import assert from 'node:assert/strict'
import {EventEmitter, once} from 'node:events'
import test from 'node:test'
import NativeCaptureProcess from '../lib/units/ios-device/plugins/screen/native-capture-process.js'
import IosScreenCapture from '../lib/units/ios-device/plugins/screen/screen-capture.js'

function fixture(serial) {
    const child = Object.assign(new EventEmitter(), {
        connected: true, exitCode: null, signalCode: null,
        send(options) {
            assert.equal(options.serial, serial)
            assert.equal('recoverScreenCapture' in options, false)
        },
        disconnect() {
            child.connected = false
            setImmediate(() => child.emit('exit', 0))
        }
    })
    class Native extends NativeCaptureProcess {
        constructor(options) {
            super(options, () => child)
        }
    }
    class Mjpeg extends EventEmitter {
        async start() { return {name: serial} }
        stop() {}
    }
    const capture = new IosScreenCapture({serial, recoverScreenCapture() {}}, {NativeCapture: Native, MjpegCapture: Mjpeg})
    return {child, capture}
}

test('native process crash during startup selects MJPEG and ignores late child messages', async() => {
    const {child, capture} = fixture('crash-before-ready')
    const packets = []
    capture.on('packet', packet => packets.push(packet))
    const pending = capture.start()
    child.emit('exit', null, 'SIGSEGV')
    assert.equal((await pending).source, 'mjpeg')
    child.emit('message', {type: 'packet', packet: {data: Buffer.from('late')}})
    assert.equal(packets.length, 0)
    capture.stop()
})

test('VideoToolbox crash after the first frame preserves the active viewer', async() => {
    const {child, capture} = fixture('crash-after-ready')
    const packets = []
    capture.on('packet', packet => packets.push(packet))
    const pending = capture.start()
    child.emit('message', {type: 'packet', packet: {data: Buffer.from('native')}})
    child.emit('message', {type: 'ready', info: {name: 'device'}})
    assert.equal((await pending).source, 'native')
    child.emit('exit', null, 'SIGSEGV')
    await capture.fallbackPromise
    assert.equal(capture.source, 'mjpeg')
    capture.inner.emit('packet', {data: Buffer.from('recovered')})
    assert.deepEqual(packets.map(p => p.data.toString()), ['native', 'recovered'])
    capture.stop()
})

test('real child reports missing serial and exits without loading a device', async() => {
    const capture = new NativeCaptureProcess({})
    const pending = capture.start()
    const exited = once(capture.child, 'exit')
    await assert.rejects(pending, /requires a device UDID/)
    await exited
    assert.equal(capture.child, null)
})
