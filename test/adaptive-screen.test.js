import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import test from 'node:test'
import {
    AUTO_QUALITY, StreamQuality, encoderOptions, fastest, jpegQuality, monitorScreen, profiles
} from '../lib/units/device/plugins/screen/adaptive.js'
import Transport from '../lib/units/device/plugins/screen/webrtc.js'

test('ignores spikes, reduces promptly, then climbs two tiers per stable window', () => {
    const q = new StreamQuality()
    q.sample(800)
    q.sample(10)
    assert.equal(q.profile.fps, 60)
    q.sample(800)
    q.sample(700)
    assert.equal(q.profile.fps, 10)
    for (const fps of [25, 60]) {
        for (let i = 0; i < 6; i++) q.sample(30)
        assert.equal(q.profile.fps, fps)
    }
})

test('packet loss and queued video independently constrain the stream', () => {
    const q = new StreamQuality()
    q.reportLoss(0.07)
    q.sample(15)
    q.sample(15)
    assert.equal(q.loss, 0)
    assert.equal(q.profile.fps, 15)
    for (let i = 0; i < 2; i++) {
        q.queued = 450000
        q.sample(15)
    }
    assert.equal(q.profile.fps, 10)
    const base = {maxSize: 1280, bitrate: 1500000, frameRate: 30, nativeFrameRate: 60}
    const low = encoderOptions(base, q.level)
    assert.equal(low.nativeBitrate, 320000)
    assert.equal(low.maxSize, 480)
    assert.equal(low.nativeFrameRate, 10)
    assert.equal(encoderOptions(base, fastest).frameRate, 30)
})

test('the chosen quality changes size and bitrate, and a weak connection still lowers them', () => {
    const base = {maxSize: 1280, bitrate: 1500000}
    const chosen = (level, quality) => {
        const {maxSize, bitrate} = encoderOptions(base, level, quality)
        return [maxSize, bitrate]
    }
    assert.deepEqual(chosen(fastest), [1280, 1500000])
    assert.deepEqual(chosen(fastest, AUTO_QUALITY), [1280, 1500000])
    assert.deepEqual(chosen(fastest, 10), [800, 750000])
    assert.deepEqual(chosen(fastest, 40), [1600, 3000000])
    assert.deepEqual(chosen(fastest, 80), [2560, 6000000])
    assert.deepEqual(chosen(1, 80), [640, 600000])

    const jpeg = quality => [fastest, 0].map(level => jpegQuality(profiles[level], quality))
    assert.deepEqual([AUTO_QUALITY, 10, 80].map(jpeg), [[45, 12], [10, 10], [80, 12]])
})

test('probes ignore unrelated heartbeat replies and stop on disconnect', t => {
    t.mock.timers.enable({apis: ['setInterval']})
    const ws = Object.assign(new EventEmitter(), {bufferedAmount: 0, readyState: 1})
    const probes = []
    ws.ping = token => probes.push(token)
    let samples = 0
    monitorScreen(ws, () => samples++)
    t.mock.timers.tick(500)
    ws.emit('pong', Buffer.from(''))
    assert.equal(samples, 0)
    ws.emit('pong', Buffer.from(probes[0]))
    assert.equal(samples, 1)
    ws.emit('close')
    t.mock.timers.tick(4000)
    assert.equal(probes.length, 1)
})

test('adapts the shared encoder only when all viewers need less bandwidth', async() => {
    let latest
    class Capture extends EventEmitter {
        constructor(options) {
            super()
            latest = this
            this.options = options
        }
        async start() {
            return {width: 640, height: 960}
        }
        stop() {}
    }
    const transport = new Transport({serial: 'test'}, {H264Capture: Capture})
    const slow = {}
    const fast = {}
    transport.webSocketClients.set('a', slow)
    transport.webSocketClients.set('b', fast)
    transport.quality.set(slow, {level: 1})
    transport.quality.set(fast, {level: 4})
    await transport.ensureCapture()
    const original = transport.capture
    transport.adjustEncoder()
    assert.equal(transport.capture, original)
    transport.removeWebSocketClient('b')
    transport.adjustEncoder()
    await Promise.resolve()
    assert.equal(transport.capture, original)
    latest.emit('packet', {config: true, data: Buffer.from('new')})
    latest.emit('packet', {keyframe: false, data: Buffer.from('delta')})
    assert.equal(transport.capture, original)
    latest.emit('packet', {keyframe: true, data: Buffer.from('idr')})
    await transport.ensureCapture()
    assert.equal(transport.capture.options.frameRate, 15)
    assert.equal(transport.capture.options.bitrate, 600000)
    original.emit('packet', {config: true, data: Buffer.from('stale')})
    assert.equal(transport.lastConfig.data.toString(), 'new')
    assert.equal(transport.gopPackets[0].data.toString(), 'idr')
    await transport.close()
})

test('a stalled replacement leaves the active stream running and late packets are ignored', async t => {
    t.mock.timers.enable({apis: ['setTimeout']})
    const captures = []
    class Capture extends EventEmitter {
        async start() {
            captures.push(this)
            return {width: 640, height: 960}
        }
        stop() {
            this.stopped = true
        }
    }
    const transport = new Transport({serial: 'test'}, {H264Capture: Capture})
    await transport.ensureCapture()
    transport.prepareSwitch(1)
    await Promise.resolve()
    t.mock.timers.tick(3600)
    assert.equal(captures[1].stopped, true)
    captures[1].emit('packet', {config: true, data: Buffer.from('late')})
    captures[1].emit('packet', {keyframe: true, data: Buffer.from('late')})
    assert.equal(transport.capture, captures[0])
    assert.equal(transport.lastConfig, null)
    await transport.close()
})

test('a chosen quality starts a new encoder, and one that stays silent is given up', async t => {
    t.mock.timers.enable({apis: ['setTimeout', 'Date']})
    const captures = []
    class Capture extends EventEmitter {
        constructor(options) {
            super()
            this.options = options
        }
        async start() {
            captures.push(this)
            return {width: 640, height: 960}
        }
        stop() {
            this.stopped = true
        }
        show() {
            this.emit('packet', {config: true, data: Buffer.from('config')})
            this.emit('packet', {keyframe: true, data: Buffer.from('frame')})
        }
    }
    const transport = new Transport({serial: 'test'}, {H264Capture: Capture})
    const ws = {}
    transport.webSocketClients.set('a', ws)
    transport.quality.set(ws, {level: fastest})

    // A choice made before the first picture counts from the start.
    transport.changeQuality(10)
    await transport.ensureCapture()
    assert.equal(captures[0].options.maxSize, 800)

    transport.changeQuality(80)
    await Promise.resolve()
    assert.equal(captures[1].options.maxSize, 2560)
    assert.equal(transport.capture, captures[0], 'the old picture stays until the new one is there')
    captures[1].show()
    assert.equal(transport.capture, captures[1])
    assert.equal(captures[0].stopped, true)

    transport.changeQuality(40)
    await Promise.resolve()
    assert.equal(captures[2].options.maxSize, 1600)
    t.mock.timers.tick(4000)
    for (let second = 0; second < 10; second++) {
        t.mock.timers.tick(1000)
        transport.adjustEncoder()
        await Promise.resolve()
    }
    assert.equal(captures.length, 3)
    assert.equal(transport.capture, captures[1])
    await transport.close()
})

test('iOS uses WDA for a stalled native stream and restores native on a quality upgrade', async() => {
    class Capture extends EventEmitter {
        constructor(options) {
            super()
            this.source = options.captureMode
        }
        async start() {
            this.emit('packet', {config: true, data: Buffer.from('config')})
            this.emit('packet', {keyframe: true, data: Buffer.from('frame')})
            return {source: this.source}
        }
        stop() {}
    }
    const transport = new Transport({serial: 'test'}, {H264Capture: Capture}, {
        platform: 'iOS', captureOptions: {captureMode: 'native'}
    })
    const ws = {}
    transport.webSocketClients.set('a', ws)
    const quality = {level: fastest}
    transport.quality.set(ws, quality)
    await transport.ensureCapture()
    transport.lastFrameAt = Date.now() - 3000
    for (const [level, source] of [[fastest, 'mjpeg'], [1, 'mjpeg'], [fastest, 'native']]) {
        quality.level = level
        transport.nextAdjustment = 0
        transport.adjustEncoder()
        await Promise.resolve()
        await transport.ensureCapture()
        assert.equal(transport.capture.source, source)
    }
    await transport.close()
})
