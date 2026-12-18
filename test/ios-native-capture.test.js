import assert from 'node:assert/strict'
import test from 'node:test'
import IosNativeH264Capture, {
    displayCrop,
    NATIVE_STREAM_NO_TUNNEL,
    NATIVE_STREAM_UNSUPPORTED,
    withPictureSize
} from '../lib/units/ios-device/plugins/screen/native-h264-capture.js'

const startCode = Buffer.from([0, 0, 0, 1])
const annexB = (...nals) => Buffer.concat(nals.flatMap(nal => [startCode, Buffer.from(nal)]))
const SPS = [0x67, 1, 2]
const PPS = [0x68, 3]
const IDR = [0x65, 4, 5]
const P_FRAME = [0x41, 6]

// iPhone 17 (iOS 27.0): a 1206x2624 screen coded in 1216x2656
const IPHONE_SIZE = {codedWidth: 1216, codedHeight: 2656, displayWidth: 1206, displayHeight: 2624}

function fakeModules({supported = true, units = [], endAfterUnits = false, size = IPHONE_SIZE, streamStatus} = {}) {
    const calls = {display: null, transcodeOptions: null, captureStopped: false, displayClosed: false, statusChecks: 0}
    const display = {
        isStreamingSupported: async() => supported,
        getMediaStreamServerStatus: () => {
            calls.statusChecks += 1
            return streamStatus()
        },
        close: async() => {
            calls.displayClosed = true
        }
    }
    const modules = {
        Services: {
            startDisplayService: async udid => {
                calls.display = udid
                return display
            }
        },
        ScreenStreamCapture: {
            start: async() => ({
                accessUnits: async function* () {
                    yield {nals: [Buffer.from(IDR)], isKeyFrame: true, timestamp: 0, ...(size && {size})}
                },
                stop: async() => {
                    calls.captureStopped = true
                }
            })
        },
        transcode: (source, options, signal) => {
            calls.transcodeOptions = options
            return (async function* () {
                for (const unit of units) {
                    yield unit
                }
                if (!endAfterUnits) {
                    await new Promise(resolve => signal.addEventListener('abort', resolve, {once: true}))
                }
            })()
        }
    }
    return {calls, loadModules: async() => modules}
}

test('native frames become config and frame packets for the WebRTC transport', async() => {
    const {calls, loadModules} = fakeModules({units: [
        {track: 'video', data: annexB(SPS, PPS, IDR), isKeyFrame: true},
        {track: 'audio', data: Buffer.from([9]), isKeyFrame: true},
        {track: 'video', data: annexB(P_FRAME), isKeyFrame: false}
    ]})
    const capture = new IosNativeH264Capture({serial: 'udid-27', nativeFrameRate: 60, nativeBitrate: 6000000}, {loadModules})
    const packets = []
    capture.on('packet', packet => packets.push(packet))

    const info = await capture.start()
    await new Promise(resolve => setImmediate(resolve))

    assert.equal(info.name, 'udid-27')
    assert.equal(calls.display, 'udid-27')
    assert.deepEqual(calls.transcodeOptions, {codec: 'h264', fps: 60, bitrate: 6000000, crop: {width: 1206, height: 2624}})
    assert.deepEqual(packets.map(p => [Boolean(p.config), p.keyframe]), [[true, false], [false, true], [false, false]])
    assert.deepEqual(packets[0].data, annexB(SPS, PPS))
    assert.deepEqual(packets[1].data, annexB(IDR))
    capture.stop()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(calls.captureStopped, true)
    assert.equal(calls.displayClosed, true)
})

test('devices below iOS 27 are rejected as unsupported and the service is closed', async() => {
    const {calls, loadModules} = fakeModules({supported: false})
    const capture = new IosNativeH264Capture({serial: 'udid-26'}, {loadModules})

    await assert.rejects(capture.start(), error => error.code === NATIVE_STREAM_UNSUPPORTED)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(calls.displayClosed, true)
})

test('a host without the tunnel is told how to install it', async() => {
    const {loadModules} = fakeModules()
    const modules = await loadModules()
    modules.Services.startDisplayService = async() => {
        throw Object.assign(new Error('Tunnel registry request failed'), {code: 'ERR_TUNNEL_AVAILABILITY'})
    }
    const capture = new IosNativeH264Capture({serial: 'udid-27'}, {loadModules: async() => modules})

    await assert.rejects(capture.start(), error =>
        error.code === NATIVE_STREAM_NO_TUNNEL && /mercury ios-tunnel install/.test(error.message))
})

test('missing native stream packages reject startup', async() => {
    const capture = new IosNativeH264Capture({serial: 'udid'}, {
        loadModules: async() => {
            throw new Error('Cannot find package appium-ios-remotexpc')
        }
    })

    await assert.rejects(capture.start(), /packages are not installed/)
})

test('a native stream that ends right after its first frame is reported', async() => {
    const {loadModules} = fakeModules({
        units: [{track: 'video', data: annexB(SPS, PPS, IDR), isKeyFrame: true}],
        endAfterUnits: true
    })
    const capture = new IosNativeH264Capture({serial: 'udid-ends'}, {loadModules})
    const failures = []
    capture.on('error', error => failures.push(error.message))

    // Depending on timing the end fails startup or arrives as an error event right after it
    await capture.start().catch(error => failures.push(error.message))
    await new Promise(resolve => setImmediate(resolve))

    assert.equal(failures.length, 1)
    assert.match(failures[0], /stream (ended|stopped during startup)/)
})

test('a native stream that ends mid-session reports an error', async() => {
    const units = [{track: 'video', data: annexB(SPS, PPS, IDR), isKeyFrame: true}]
    const {loadModules} = fakeModules({units, endAfterUnits: true})
    const modules = await loadModules()
    const release = Promise.withResolvers()
    const transcode = modules.transcode
    modules.transcode = (source, options, signal) => (async function* () {
        yield* transcode(source, options, signal)
        await release.promise
    })()
    const capture = new IosNativeH264Capture({serial: 'udid-ends-later'}, {loadModules: async() => modules})
    const errors = []
    capture.on('error', error => errors.push(error.message))

    await capture.start()
    release.resolve()
    await new Promise(resolve => setImmediate(resolve))

    assert.deepEqual(errors, ['iOS native screen stream ended'])
})

async function startSilentStream(t, streamStatus) {
    t.mock.timers.enable({apis: ['setInterval', 'setTimeout', 'Date']})
    const {calls, loadModules} = fakeModules({
        units: [{track: 'video', data: annexB(SPS, PPS, IDR), isKeyFrame: true}],
        streamStatus
    })
    const capture = new IosNativeH264Capture({serial: 'udid-still', nativeStallTimeoutMs: 3000}, {loadModules})
    const errors = []
    capture.on('error', error => errors.push(error.message))
    await capture.start()
    const advance = async ms => {
        for (let elapsed = 0; elapsed < ms; elapsed += 1000) {
            t.mock.timers.tick(1000)
            await new Promise(resolve => setImmediate(resolve))
        }
    }
    return {calls, capture, errors, advance}
}

test('a still screen that sends no frames keeps its native stream', async t => {
    const {calls, capture, errors, advance} = await startSilentStream(t, async() => ({running: true, sessions: [{}]}))

    await advance(30000)

    assert.deepEqual(errors, [])
    assert.ok(calls.statusChecks >= 2)
    capture.stop()
})

test('a silent stream the device no longer runs is reported as stalled', async t => {
    const {capture, errors, advance} = await startSilentStream(t, async() => ({running: true, sessions: []}))

    await advance(5000)

    assert.deepEqual(errors, ['iOS native screen stream stalled for 3000 ms and the device reports no running stream'])
    capture.stop()
})

test('a silent stream whose tunnel does not answer is reported as stalled', async t => {
    const {capture, errors, advance} = await startSilentStream(t, () => new Promise(() => {}))

    await advance(10000)

    assert.equal(errors.length, 1)
    assert.match(errors[0], /stalled for 3000 ms: no stream status within 5000 ms/)
    capture.stop()
})

test('crops to the screen size the device reports, rounded down to even', () => {
    assert.deepEqual(displayCrop(IPHONE_SIZE), {width: 1206, height: 2624})
    assert.deepEqual(displayCrop({displayWidth: 1179, displayHeight: 2556}), {width: 1178, height: 2556})
    assert.equal(displayCrop(undefined), null)
    assert.equal(displayCrop({displayWidth: 0, displayHeight: 2360}), null)
})

test('streams the whole frame when the device reports no screen size', async() => {
    const {calls, loadModules} = fakeModules({size: null, units: [
        {track: 'video', data: annexB(SPS, PPS, IDR), isKeyFrame: true}
    ]})
    const capture = new IosNativeH264Capture({serial: 'udid-27'}, {loadModules})

    await capture.start()

    assert.deepEqual(calls.transcodeOptions, {codec: 'h264', fps: 30, bitrate: 4000000})
    capture.stop()
})

test('a stale tunnel is recreated once and the stream started again', async() => {
    const {loadModules} = fakeModules({units: [{track: 'video', data: annexB(SPS, PPS, IDR), isKeyFrame: true}]})
    const modules = await loadModules()
    const startDisplayService = modules.Services.startDisplayService
    let attempts = 0
    modules.Services.startDisplayService = async udid => {
        if (++attempts === 1) {
            throw Object.assign(new Error('read ECONNRESET'), {code: 'ECONNRESET'})
        }
        return startDisplayService(udid)
    }
    const restarts = []
    const capture = new IosNativeH264Capture({serial: 'udid-stale'}, {
        loadModules: async() => modules,
        restartTunnel: async(udid, {reason}) => restarts.push([udid, reason])
    })

    await capture.start()

    assert.deepEqual(restarts, [['udid-stale', 'read ECONNRESET']])
    assert.equal(attempts, 2)
    capture.stop()
})

test('a tunnel that stays broken after one restart fails startup', async() => {
    const {loadModules} = fakeModules()
    const modules = await loadModules()
    modules.Services.startDisplayService = async() => {
        throw Object.assign(new Error('read ECONNRESET'), {code: 'ECONNRESET'})
    }
    let restarts = 0
    const capture = new IosNativeH264Capture({serial: 'udid-dead'}, {
        loadModules: async() => modules,
        restartTunnel: async() => restarts++
    })

    await assert.rejects(capture.start(), /ECONNRESET/)
    assert.equal(restarts, 1)
})

test('display still closes when the tunnel disappears during native capture cleanup', async() => {
    const capture = new IosNativeH264Capture()
    let closed = false
    capture.capture = {stop: async() => { throw new Error('read ECONNRESET') }}
    capture.display = {close: async() => { closed = true }}
    capture.stop()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(closed, true)
})

// HEVC TRAIL_R slices from an iPhone 17 Pro Max (iOS 27) scrolling fast. The
// device scales pictures down to 720x1280, whose zero low byte shifts the
// trailer's emulation prevention away from the pattern remotexpc matches.
const SLICE = [0x02, 0x01, 0xaf, 0x3d, 0x20, 0x00, 0xf9, 0x80]
const SCALED_TRAILER = [0x02, 0xd0, 0x05, 0x00, 0x00, 0x03, 0x00, 0x00, 0x03, 0x00, 0x05, 0x28, 0x0b, 0x34, 0x03]
const FULL_TRAILER = [0x05, 0x30, 0x0b, 0x50, 0x00, 0x00, 0x03, 0x00, 0x00, 0x05, 0x28, 0x0b, 0x34, 0x03]

test('reads the picture size of slices whose trailer escaping remotexpc misses', () => {
    const unit = {nals: [Buffer.from([...SLICE, ...SCALED_TRAILER])], isKeyFrame: false, timestamp: 1}
    const sized = withPictureSize(unit)
    assert.deepEqual(sized.size, {codedWidth: 720, codedHeight: 1280, displayWidth: 1320, displayHeight: 2868})
    assert.deepEqual(sized.nals, [Buffer.from(SLICE)])
    assert.equal(sized.timestamp, 1)

    assert.deepEqual(withPictureSize({nals: [Buffer.from([...SLICE, ...FULL_TRAILER])]}).size,
        {codedWidth: 1328, codedHeight: 2896, displayWidth: 1320, displayHeight: 2868})
})

test('leaves units with a known size or without a trailer unchanged', () => {
    const known = {nals: [Buffer.from([...SLICE, ...SCALED_TRAILER])], size: IPHONE_SIZE}
    assert.equal(withPictureSize(known), known)
    const plain = {nals: [Buffer.from([...SLICE, 0x12, 0x34, 0x03])]}
    assert.equal(withPictureSize(plain), plain)
    const corrupt = Buffer.from([...SLICE, ...SCALED_TRAILER])
    corrupt[corrupt.length - 8] = 0x01
    assert.equal(withPictureSize({nals: [corrupt]}).size, undefined)
})

test('the transcoder receives the picture size of every native unit', async() => {
    const {loadModules} = fakeModules()
    const modules = await loadModules()
    const received = []
    modules.ScreenStreamCapture.start = async() => ({
        accessUnits: async function* () {
            yield {nals: [Buffer.from(IDR)], isKeyFrame: true, timestamp: 0, size: IPHONE_SIZE}
            yield {nals: [Buffer.from([...SLICE, ...SCALED_TRAILER])], isKeyFrame: false, timestamp: 1}
        },
        stop: async() => {}
    })
    modules.transcode = (source, options, signal) => (async function* () {
        for await (const unit of source) {
            received.push(unit)
            yield {track: 'video', data: annexB(SPS, PPS, IDR), isKeyFrame: true}
        }
        await new Promise(resolve => signal.addEventListener('abort', resolve, {once: true}))
    })()
    const capture = new IosNativeH264Capture({serial: 'udid-27'}, {loadModules: async() => modules})
    await capture.start()
    await new Promise(resolve => setImmediate(resolve))

    assert.deepEqual(received.map(unit => unit.size?.codedWidth), [1216, 720])
    capture.stop()
})
