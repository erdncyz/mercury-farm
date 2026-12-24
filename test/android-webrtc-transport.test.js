import assert from 'node:assert/strict'
import EventEmitter from 'node:events'
import test from 'node:test'
import {RTCPeerConnection, useH264} from 'werift'
import AndroidWebRtcTransport, {H264RtpPacketizer} from '../lib/units/device/plugins/screen/webrtc.js'

class FakeCapture extends EventEmitter {
    async start() {
        return {name: 'test-device', width: 1080, height: 2400}
    }

    stop() {}
}

test('packetizes oversized Annex-B NAL units as RFC 6184 FU-A packets', () => {
    const packetizer = new H264RtpPacketizer(102)
    const idr = Buffer.concat([Buffer.from([0, 0, 0, 1, 0x65]), Buffer.alloc(3000, 0xab)])
    const packets = packetizer.packetize(idr, 90000)

    assert.equal(packets.length, 3)
    assert.equal(packets[0].payload[0] & 0x1f, 28)
    assert.equal(packets[0].payload[1] & 0x80, 0x80)
    assert.equal(packets.at(-1).payload[1] & 0x40, 0x40)
    assert.equal(packets.at(-1).header.marker, true)
    assert.deepEqual(
        packets.map(packet => packet.header.sequenceNumber),
        packets.map((_, index) => (packets[0].header.sequenceNumber + index) & 0xffff)
    )
})

test('bootstraps a newly connected peer with codec config and the current GOP', () => {
    const transport = new AndroidWebRtcTransport({
        serial: 'android-test',
        screenWebrtc: true,
        screenWebrtcIceServers: '[]'
    }, {H264Capture: FakeCapture})
    const written = []
    const peer = {
        packetizer: new H264RtpPacketizer(102),
        track: {writeRtp: packet => written.push(packet)},
        bytes: 0,
        packets: 0
    }

    transport.onPacket({config: true, data: Buffer.from([0, 0, 0, 1, 0x67, 1]), pts: 0})
    transport.onPacket({keyframe: true, data: Buffer.from([0, 0, 0, 1, 0x65, 2]), pts: 1000000})
    transport.onPacket({keyframe: false, data: Buffer.from([0, 0, 0, 1, 0x41, 3]), pts: 1033000})
    transport.sendBootstrap(peer)

    assert.deepEqual(written.map(packet => packet.payload[0] & 0x1f), [7, 5, 1])
    assert.deepEqual(written.map(packet => packet.header.timestamp), [90000, 90000, 92970])
    assert.equal(peer.packets, 3)
})

test('a source codec change waits for a new IDR instead of replaying the old GOP', async() => {
    const transport = new AndroidWebRtcTransport({
        serial: 'ios-source-change',
        screenWebrtc: true,
        screenWebrtcIceServers: '[]'
    }, {H264Capture: FakeCapture})
    const oldConfig = {config: true, data: Buffer.from([0, 0, 0, 1, 0x67, 1]), pts: 1}
    const newConfig = {config: true, data: Buffer.from([0, 0, 0, 1, 0x67, 2]), pts: 4}
    transport.onPacket(oldConfig)
    transport.onPacket({keyframe: true, data: Buffer.from([0, 0, 0, 1, 0x65, 1]), pts: 2})
    transport.onPacket({keyframe: false, data: Buffer.from([0, 0, 0, 1, 0x41, 1]), pts: 3})

    transport.onPacket(newConfig)
    assert.deepEqual(transport.gopPackets, [])
    assert.equal(transport.gopBytes, 0)

    const sent = []
    const ws = {
        readyState: 1,
        bufferedAmount: 0,
        send(value, options, callback) {
            sent.push(value)
            callback?.()
        }
    }
    await transport.addWebSocketClient('new-viewer', ws)
    assert.equal(sent.length, 2, 'the viewer receives metadata and new config without the old GOP')
    assert.deepEqual(sent[1].subarray(9), newConfig.data)

    const written = []
    const peer = {
        packetizer: new H264RtpPacketizer(102),
        track: {writeRtp: packet => written.push(packet)},
        bytes: 0,
        packets: 0
    }
    transport.sendBootstrap(peer)
    const delta = {keyframe: false, data: Buffer.from([0, 0, 0, 1, 0x41, 2]), pts: 5}
    transport.onPacket(delta)
    transport.sendPacket(peer, delta)
    assert.equal(sent.length, 2, 'WebSocket viewers wait for a keyframe from the new source')
    assert.equal(written.length, 0, 'WebRTC viewers wait for a keyframe from the new source')

    const idr = {keyframe: true, data: Buffer.from([0, 0, 0, 1, 0x65, 2]), pts: 6}
    transport.onPacket(idr)
    transport.sendPacket(peer, idr)
    assert.equal(sent.length, 3)
    assert.deepEqual(sent[2].subarray(9), idr.data)
    assert.deepEqual(written.map(packet => [...packet.payload]), [[0x67, 2], [0x65, 2]])
    await transport.close()
})

test('an identical codec config preserves the cached GOP for new viewers', () => {
    const transport = new AndroidWebRtcTransport({
        serial: 'android-identical-config',
        screenWebrtc: true,
        screenWebrtcIceServers: '[]'
    }, {H264Capture: FakeCapture})
    const data = Buffer.from([0, 0, 0, 1, 0x67, 1])
    const idr = {keyframe: true, data: Buffer.from([0, 0, 0, 1, 0x65, 1]), pts: 2}
    transport.onPacket({config: true, data, pts: 1})
    transport.onPacket(idr)

    transport.onPacket({config: true, data: Buffer.from(data), pts: 3})

    assert.deepEqual(transport.gopPackets, [idr])
    assert.equal(transport.gopBytes, idr.data.length)
})

test('rotates the ICE port window between sessions to dodge stale UDP NAT flows', () => {
    const transport = new AndroidWebRtcTransport({
        serial: 'android-test',
        screenWebrtc: true,
        screenWebrtcIceServers: '[]',
        screenWebrtcPortMin: 13000,
        screenWebrtcPortMax: 13100
    }, {H264Capture: FakeCapture})
    transport.portRotation = 0

    const first = transport.allocateIcePortRange()
    const second = transport.allocateIcePortRange()

    assert.deepEqual(first, [13000, 13015])
    assert.deepEqual(second, [13016, 13031])
    assert.ok(first[1] < second[0])
})

test('keeps the full ICE port range when it is too small to rotate', () => {
    const transport = new AndroidWebRtcTransport({
        serial: 'android-test',
        screenWebrtc: true,
        screenWebrtcIceServers: '[]',
        screenWebrtcPortMin: 15000,
        screenWebrtcPortMax: 15010
    }, {H264Capture: FakeCapture})

    assert.deepEqual(transport.allocateIcePortRange(), [15000, 15010])
    assert.deepEqual(transport.allocateIcePortRange(), [15000, 15010])
})

test('streams codec config and H.264 frames over the authenticated WebSocket', async () => {
    const sent = []
    const ws = {
        readyState: 1,
        bufferedAmount: 0,
        send(value, options, callback) {
            sent.push({value, options})
            callback?.()
        }
    }
    const transport = new AndroidWebRtcTransport({
        serial: 'android-test',
        screenWebrtc: true,
        screenWebrtcIceServers: '[]'
    }, {H264Capture: FakeCapture})

    await transport.handleMessage('client-1', ws, 'h264_on')
    transport.onPacket({config: true, data: Buffer.from([0, 0, 0, 1, 0x67]), pts: 0})
    transport.onPacket({keyframe: true, data: Buffer.from([0, 0, 0, 1, 0x65]), pts: 123456})

    const codec = JSON.parse(sent[0].value)
    assert.deepEqual(codec, {type: 'codec', codec: 'h264', width: 1080, height: 2400})
    assert.equal(sent[1].options.binary, true)
    assert.equal(sent[1].value.readUInt8(0), 1)
    assert.equal(sent[2].value.readUInt8(0), 2)
    assert.equal(sent[2].value.readBigUInt64BE(1), 123456n)
    assert.deepEqual(sent[2].value.subarray(9), Buffer.from([0, 0, 0, 1, 0x65]))

    transport.removeWebSocketClient('client-1')
    assert.ok(transport.capture)
    await transport.close()
})

test('drops stale WebSocket deltas until the next keyframe after backpressure', async () => {
    const sent = []
    const ws = {
        readyState: 1,
        bufferedAmount: 0,
        send(value, options, callback) {
            sent.push({value, options})
            callback?.()
        }
    }
    const transport = new AndroidWebRtcTransport({
        serial: 'ios-latency-test',
        screenWebrtc: true,
        screenWebrtcIceServers: '[]'
    }, {H264Capture: FakeCapture})

    await transport.handleMessage('client-1', ws, 'h264_on')
    const messagesBeforeFrames = sent.length
    ws.bufferedAmount = 600 * 1024
    transport.onPacket({keyframe: false, data: Buffer.from([0, 0, 0, 1, 0x41, 1]), pts: 1})
    ws.bufferedAmount = 0
    transport.onPacket({keyframe: false, data: Buffer.from([0, 0, 0, 1, 0x41, 2]), pts: 2})
    transport.onPacket({keyframe: true, data: Buffer.from([0, 0, 0, 1, 0x65, 3]), pts: 3})
    transport.onPacket({keyframe: false, data: Buffer.from([0, 0, 0, 1, 0x41, 4]), pts: 4})

    const frameMessages = sent.slice(messagesBeforeFrames)
    assert.equal(frameMessages.length, 2)
    assert.equal(frameMessages[0].value.readUInt8(0), 2)
    assert.deepEqual(frameMessages[0].value.subarray(9), Buffer.from([0, 0, 0, 1, 0x65, 3]))
    assert.deepEqual(frameMessages[1].value.subarray(9), Buffer.from([0, 0, 0, 1, 0x41, 4]))

    await transport.close()
})

test('answers an H.264 WebRTC offer over the authenticated screen signaling channel', async () => {
    const sent = []
    const ws = {
        readyState: 1,
        send(value, callback) {
            sent.push(JSON.parse(value))
            callback?.()
        }
    }
    const transport = new AndroidWebRtcTransport({
        serial: 'android-test',
        screenWebrtc: true,
        screenWebrtcIceServers: '[]',
        screenWebrtcPortMin: 15000,
        screenWebrtcPortMax: 15020
    }, {H264Capture: FakeCapture})
    const browser = new RTCPeerConnection({
        codecs: {video: [useH264({payloadType: 102})]},
        iceUseDefaultStunServer: false,
        icePortRange: [15021, 15040]
    })
    const browserCandidates = []
    browser.onIceCandidate.subscribe(candidate => browserCandidates.push(candidate || null))

    try {
        browser.addTransceiver('video', {direction: 'recvonly'})
        const offer = await browser.createOffer()
        await browser.setLocalDescription(offer)

        await transport.handleMessage('peer-1', ws, JSON.stringify({
            type: 'webrtc_offer',
            sdp: browser.localDescription
        }))
        for (const candidate of browserCandidates) {
            await transport.handleMessage('peer-1', ws, JSON.stringify({type: 'webrtc_ice', candidate}))
        }

        const answer = sent.find(message => message.type === 'webrtc_answer')
        assert.ok(answer)
        assert.equal(answer.sdp.type, 'answer')
        assert.match(answer.sdp.sdp, /H264\/90000/i)
        await browser.setRemoteDescription(answer.sdp)
        for (const message of sent.filter(item => item.type === 'webrtc_ice')) {
            await browser.addIceCandidate(message.candidate)
        }
        assert.equal(transport.peers.size, 1)
        // A farm without STUN servers asks none outside, and no server holds up the answer.
        const {iceUseDefaultStunServer, iceGatheringCompletion} = transport.peers.get('peer-1').pc.config
        assert.deepEqual({iceUseDefaultStunServer, iceGatheringCompletion}, {iceUseDefaultStunServer: false, iceGatheringCompletion: 'standard'})
    } finally {
        await browser.close()
        await transport.close()
    }
})

class RecordingCapture extends FakeCapture {
    static instances = []

    constructor(options) {
        super()
        this.options = options
        this.stopped = false
        RecordingCapture.instances.push(this)
    }

    stop() {
        this.stopped = true
    }
}

function transportWithCaptureMode(captureMode) {
    RecordingCapture.instances = []
    return new AndroidWebRtcTransport({
        serial: 'ios-test',
        screenWebrtc: true,
        screenWebrtcIceServers: '[]'
    }, {H264Capture: RecordingCapture}, {captureOptions: {captureMode}})
}

test('applies an updated capture mode on the next capture start', async() => {
    const transport = transportWithCaptureMode('mjpeg')
    await transport.ensureCapture()
    transport.webSocketClients.set('viewer', {})

    transport.updateCaptureOptions({captureMode: 'auto'})
    assert.equal(RecordingCapture.instances[0].stopped, false, 'active viewers keep their capture')

    transport.webSocketClients.clear()
    transport.stopCapture()
    await transport.ensureCapture()
    assert.equal(RecordingCapture.instances[1].options.captureMode, 'auto')
    transport.stopCapture()
})

test('drops an idle capture so a new capture mode is not masked by it', async() => {
    const transport = transportWithCaptureMode('mjpeg')
    await transport.ensureCapture()

    transport.updateCaptureOptions({captureMode: 'auto'})
    assert.equal(RecordingCapture.instances[0].stopped, true)
    assert.equal(transport.capture, null)
})

async function offerFromBrowser(transport, id) {
    const browser = new RTCPeerConnection({codecs: {video: [useH264({payloadType: 102})]}})
    try {
        browser.addTransceiver('video', {direction: 'recvonly'})
        await browser.setLocalDescription(await browser.createOffer())
        await transport.createPeer(id, {readyState: 1, send() {}}, {sdp: browser.localDescription})
    }
    finally {
        await browser.close()
    }
}

test('a WebRTC viewer of a capture left idle gets a fresh capture, not its stale GOP', async() => {
    const transport = transportWithCaptureMode('auto')
    await transport.ensureCapture()
    transport.onPacket({config: true, data: Buffer.from([0, 0, 0, 1, 0x67, 1]), pts: 0})
    transport.onPacket({keyframe: true, data: Buffer.from([0, 0, 0, 1, 0x65, 2]), pts: 1000000})
    transport.scheduleCaptureStop()

    try {
        await offerFromBrowser(transport, 'viewer')
        assert.equal(RecordingCapture.instances[0].stopped, true)
        assert.equal(RecordingCapture.instances.length, 2)
        assert.deepEqual(transport.gopPackets, [])
    }
    finally {
        await transport.close()
    }
})

test('a WebRTC viewer joining a watched capture keeps it running', async() => {
    const transport = transportWithCaptureMode('auto')
    await transport.ensureCapture()
    transport.webSocketClients.set('other', {readyState: 1, send() {}})

    try {
        await offerFromBrowser(transport, 'viewer')
        assert.equal(RecordingCapture.instances[0].stopped, false)
        assert.equal(RecordingCapture.instances.length, 1)
    }
    finally {
        await transport.close()
    }
})

test('capture failure reaches H.264 WebSocket viewers without a WebRTC peer', () => {
    const transport = new AndroidWebRtcTransport({serial: 'ios-test'}, {H264Capture: FakeCapture}, {platform: 'iOS'})
    const messages = []
    transport.webSocketClients.set('viewer', {readyState: 1, send: data => messages.push(JSON.parse(data))})
    transport.onCaptureError(new Error('encoder stalled'))
    assert.equal(messages.length, 1)
    assert.equal(messages[0].reason, 'capture_failed')
})

test('a start that failed is reported with its reason and is not kept for the next attempt', async() => {
    const failures = [Object.assign(new Error('in the way'), {code: 'BUSY'}), Object.assign(new Error('in the way'), {code: 'BUSY'})]
    class BusyCapture extends FakeCapture {
        start() {
            const failure = failures.shift()
            return failure ? Promise.reject(failure) : super.start()
        }
    }
    const transport = new AndroidWebRtcTransport({serial: 'ios-busy'}, {H264Capture: BusyCapture}, {
        platform: 'iOS',
        captureOptions: {nativeOnly: true},
        failureReason: error => `was ${error.code}`
    })
    const logged = []
    transport.log = {...transport.log, info() {}, error: (...args) => logged.push(args)}
    const messages = []
    const ws = {readyState: 1, bufferedAmount: 0, send: data => messages.push(JSON.parse(data))}
    for (let attempt = 0; attempt < 3; attempt++) {
        assert.equal(await transport.handleMessage('viewer', ws, 'h264_on'), true)
    }
    assert.deepEqual(messages.map(({type, reason}) => [type, reason]),
        [['webrtc_error', 'was BUSY'], ['webrtc_error', 'was BUSY'], ['codec', undefined]])
    assert.equal(logged.length, 1, 'the same failure is logged once')
    transport.stopCapture()
})

test('a viewer asking for a keyframe gets a replacement encoder, at most once per interval', async() => {
    const started = []
    class CountingCapture extends FakeCapture {
        constructor(config) {
            super()
            started.push(this)
            this.replacement = config.replacement
        }

        stop() {
            this.stopped = true
        }
    }
    const transport = new AndroidWebRtcTransport({
        serial: 'android-keyframe',
        screenWebrtc: true,
        screenWebrtcIceServers: '[]'
    }, {H264Capture: CountingCapture})
    const written = []
    const peer = {
        packetizer: new H264RtpPacketizer(102),
        track: {writeRtp: packet => written.push(packet.payload[0] & 0x1f)},
        bytes: 0,
        packets: 0,
        connected: true
    }
    transport.peers.set('viewer', peer)
    await transport.ensureCapture()
    const [first] = started
    first.emit('packet', {config: true, data: Buffer.from([0, 0, 0, 1, 0x67, 1]), pts: 0})
    first.emit('packet', {keyframe: true, data: Buffer.from([0, 0, 0, 1, 0x65, 1]), pts: 1000})

    // A still screen: the browser asks only because no frame has come for a while.
    transport.lastFrameAt = Date.now() - 3000
    transport.refreshKeyframe(peer)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(started.length, 1)

    // The same still screen, but the browser has reported packets missing.
    first.emit('packet', {keyframe: false, data: Buffer.from([0, 0, 0, 1, 0x41, 1]), pts: 1100})
    transport.lastFrameAt = Date.now() - 3000
    peer.lossSinceKeyframe = true
    written.length = 0

    transport.refreshKeyframe(peer)
    transport.refreshKeyframe(peer)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(started.length, 2)
    assert.equal(started[1].replacement, true)

    // The stream stays on the old encoder until the new one has an IDR.
    first.emit('packet', {keyframe: false, data: Buffer.from([0, 0, 0, 1, 0x41, 2]), pts: 2000})
    started[1].emit('packet', {config: true, data: Buffer.from([0, 0, 0, 1, 0x67, 1]), pts: 0})
    assert.equal(transport.capture, first)
    started[1].emit('packet', {keyframe: true, data: Buffer.from([0, 0, 0, 1, 0x65, 3]), pts: 500})
    assert.equal(transport.capture, started[1])
    assert.equal(first.stopped, true)
    assert.deepEqual(written, [1, 7, 5])
    assert.equal(peer.lossSinceKeyframe, false)

    transport.refreshKeyframe(peer)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(started.length, 2)
    await transport.stop?.()
})
