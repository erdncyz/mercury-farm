import assert from 'node:assert/strict'
import test from 'node:test'
import {failureReason} from '../lib/units/ios-device/plugins/screen/stream.js'
import IosNativeH264Capture, {
    displayCrop,
    NATIVE_STREAM_NO_TUNNEL,
    NATIVE_STREAM_UNSUPPORTED,
    TranscoderIntake,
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
    assert.deepEqual(calls.transcodeOptions,
        {codec: 'h264', fps: 60, bitrate: 6000000, videoClockRate: 24000, crop: {width: 1206, height: 2624}})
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

    assert.deepEqual(calls.transcodeOptions, {codec: 'h264', fps: 30, bitrate: 4000000, videoClockRate: 24000})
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

// The device's clock: 400 ticks a picture at 60 pictures a second, which the transcoder gives back as microseconds.
const TICKS = 400
const microsOf = index => Math.round(index * TICKS * 1000000 / 24000)

function intakeAt60(overrides = {}) {
    const state = {now: 0, asked: 0, lost: 0}
    const intake = new TranscoderIntake({
        requestKeyFrame: () => {
            state.asked += 1
        },
        lostPictures: () => state.lost,
        now: () => state.now,
        ...overrides
    })
    let index = 0
    // The device's next picture. One comes every 1/60 s; those of `atOnce` reach the Mac together.
    const offer = ({key = false, atOnce = false} = {}) => {
        const mine = index++
        if (!atOnce) {
            state.now = mine * 1000 / 60
        }
        intake.offer({timestamp: (1000 + mine * TICKS) >>> 0, isKeyFrame: key, index: mine})
        return mine
    }
    // The numbers of the pictures the transcoder gets now.
    const taken = () => {
        const numbers = []
        for (let unit = intake.take(); unit; unit = intake.take()) {
            numbers.push(unit.index)
        }
        return numbers
    }
    // The first picture went through: from here on the pictures in the transcoder are counted.
    const started = () => {
        offer({key: true})
        taken()
        intake.done(microsOf(0))
    }
    return {intake, state, offer, taken, started}
}

test('every picture goes in at once while the transcoder keeps up', () => {
    const {intake, state, offer, taken, started} = intakeAt60()
    started()
    // The device sends a keyframe every two seconds.
    for (let i = 1; i <= 600; i++) {
        offer({key: i % 120 === 0})
        assert.deepEqual(taken(), [i])
        intake.done(microsOf(i))
    }
    assert.equal(state.asked, 0)
    assert.equal(intake.report(), null)
})

test('pictures that arrive together wait for the transcoder and none is lost', () => {
    const {intake, state, offer, taken, started} = intakeAt60()
    started()
    // The keyframe among them, the eleventh, takes no picture's place: none of them has waited.
    for (let i = 0; i < 20; i++) {
        offer({atOnce: true, key: i === 10})
    }
    // Its queue would take eight and lose them all with the ninth; six go in.
    assert.deepEqual(taken(), [1, 2, 3, 4, 5, 6])
    intake.done(microsOf(1))
    assert.deepEqual(taken(), [7])
    // The keyframe does not wait for room: its queue does not lose a keyframe.
    intake.done(microsOf(4))
    assert.deepEqual(taken(), [8, 9, 10, 11])
    for (let i = 5; i <= 20; i++) {
        intake.done(microsOf(i))
        taken()
    }
    assert.equal(intake.waiting.length, 0)
    assert.equal(intake.inside.length, 0)
    assert.equal(state.asked, 0)
    assert.equal(intake.report(), null)
})

// A transcoder that returns `returned` pictures where `of` arrive.
function slowTranscoder({intake, offer, taken}, returned, of) {
    const numbers = []
    const next = options => {
        const sent = offer(options)
        if (sent % of < returned && intake.inside.length) {
            intake.done(intake.inside[0].micros)
        }
        numbers.push(...taken())
        return sent
    }
    return {numbers, next}
}

test('behind a transcoder that is too slow the device is asked for a keyframe and the pictures go on until it comes', () => {
    const stream = intakeAt60()
    const {intake, state, offer, taken, started} = stream
    started()
    // It returns two pictures where three arrive.
    const {numbers, next} = slowTranscoder(stream, 2, 3)
    let lateSince = null
    while (!state.asked) {
        next()
        if (intake.late(state.now)) {
            lateSince ??= state.now
        }
    }
    // Not at once: the pictures that wait have been late for a tenth of a second, and no fewer wait.
    const late = state.now - lateSince
    assert.equal(late >= 100 && late < 220, true, `asked after ${late} ms`)
    // Behind, it holds the pictures it works on, and not six.
    assert.equal(intake.inside.length, 3)

    // Three quarters of a second without the keyframe: asked again every quarter, and no picture is
    // dropped. Each goes in when its turn comes.
    for (let i = 0; i < 45; i++) {
        next()
    }
    assert.equal(state.asked, 4)
    assert.deepEqual(numbers, Array.from({length: numbers.length}, (_, i) => i + 1))
    assert.equal(intake.report(), null)

    // The keyframe builds on none of the pictures that wait: it takes their place, and goes in at once.
    const waiting = intake.waiting.length
    assert.equal(waiting, 31)
    const keyframe = offer({key: true})
    assert.deepEqual(taken(), [keyframe])
    assert.equal(intake.waiting.length, 0)
    assert.deepEqual(intake.report(), {skipped: waiting, asked: 4})
    assert.equal(state.asked, 4)
})

test('a transcoder that catches up after it stood still is not given a keyframe', () => {
    const {intake, state, offer, taken, started} = intakeAt60()
    started()
    // It returns nothing for 400 ms.
    const numbers = []
    for (let i = 1; i <= 24; i++) {
        offer()
        numbers.push(...taken())
    }
    assert.deepEqual(numbers, [1, 2, 3, 4, 5, 6])
    // Then two pictures where one arrives: those that wait get fewer.
    while (intake.waiting.length) {
        offer()
        for (let returned = 0; returned < 2; returned++) {
            intake.done(intake.inside[0].micros)
            numbers.push(...taken())
        }
    }
    assert.equal(numbers.length > 30, true)
    assert.deepEqual(numbers, Array.from({length: numbers.length}, (_, i) => i + 1))
    assert.equal(state.asked, 0)
    assert.equal(intake.report(), null)
})

test('a transcoder that holds pictures back is not held to three of them', () => {
    const {intake, state, offer, taken} = intakeAt60()
    // It returns a picture only when three later ones are in, and one where two arrive.
    const held = []
    const numbers = []
    let returned = 0
    for (let i = 0; i < 80; i++) {
        offer({key: i === 0})
        const got = taken()
        held.push(...got)
        numbers.push(...got)
        if (i % 2 === 0 && held.length > 3) {
            intake.done(microsOf(held.shift()))
            returned += 1
        }
        assert.equal(intake.silentFor, 0, `silent at picture ${i}`)
    }
    assert.equal(intake.counting, true)
    assert.equal(intake.behind(state.now), true)
    // It holds six, and got one more for each that it returned.
    assert.equal(intake.inside.length, 6)
    assert.equal(returned > 30, true)
    assert.equal(numbers.length, returned + 6)
    assert.deepEqual(numbers, Array.from({length: numbers.length}, (_, i) => i))
})

test('pictures that waited a second and a half for a keyframe are dropped and the next ones stay out until it comes', () => {
    const stream = intakeAt60()
    const {intake, state, offer, taken, started} = stream
    started()
    // The transcoder returns one picture where two arrive, and the device sends no keyframe.
    const {numbers, next} = slowTranscoder(stream, 1, 2)
    let sent = 0
    while (intake.keyframeWantedSince === null) {
        sent = next()
    }
    assert.deepEqual(numbers, Array.from({length: numbers.length}, (_, i) => i + 1))
    assert.equal(intake.waiting.length, 0)
    // The pictures of a second and a half, and the one that came last.
    const dropped = sent - numbers.length
    assert.equal(dropped >= 90 && dropped <= 93, true, `${dropped} dropped`)
    // Until the keyframe the pictures build on dropped ones.
    offer()
    const keyframe = offer({key: true})
    offer()
    intake.done(intake.inside.at(-1).micros)
    assert.deepEqual(taken(), [keyframe, keyframe + 1])
    assert.deepEqual(intake.report(), {skipped: dropped + 1, asked: state.asked})
    assert.equal(intake.report(), null)
})

test('pictures that arrive late and together are caught up on and not dropped', () => {
    const {intake, state, offer, taken, started} = intakeAt60()
    started()
    // The stream stood for 400 ms and hands over its pictures in one moment: old by the clock of
    // the device, but all there is to show.
    let sent = 0
    for (; sent < 24; sent++) {
        offer({atOnce: true})
    }
    const numbers = taken()
    // The transcoder takes 5 ms for a picture; the device goes on with one every 15 ms.
    for (let ms = 5; intake.waiting.length || intake.inside.length; ms += 5) {
        state.now = ms
        if (ms % 15 === 0 && sent < 80) {
            offer({atOnce: true})
            sent += 1
        }
        intake.done(intake.inside[0].micros)
        numbers.push(...taken())
    }
    assert.deepEqual(numbers, Array.from({length: sent}, (_, i) => i + 1))
    assert.equal(state.asked, 0)
    assert.equal(intake.report(), null)
})

test('the device is asked for a keyframe again only after a quarter of a second', () => {
    const {state, offer, started} = intakeAt60()
    started()
    state.lost = 1
    // 250 ms: 15 pictures at 60 a second.
    for (let i = 0; i < 15; i++) {
        offer()
    }
    assert.equal(state.asked, 1)
    offer()
    assert.equal(state.asked, 2)
})

test('pictures are not counted while the encoder opens', () => {
    const {intake, state, offer, taken} = intakeAt60()
    // The first picture comes out only after 40 more went in: none of them waits.
    for (let i = 0; i <= 40; i++) {
        offer({key: i === 0})
        assert.deepEqual(taken(), [i])
    }
    intake.done(microsOf(0))
    // Still far behind, so still not counted.
    offer()
    assert.deepEqual(taken(), [41])
    for (let i = 1; i <= 41; i++) {
        intake.done(microsOf(i))
    }
    offer()
    assert.deepEqual(taken(), [42])
    assert.equal(state.asked, 0)
})

test('a transcoder limited to fewer pictures a second is not taken for a full one', () => {
    for (const frameRate of [30, 25, 15, 10, 1]) {
        const {intake, state, offer, taken, started} = intakeAt60({frameRate})
        started()
        // It returns one picture for every 1/frameRate s and leaves out the others.
        let next = 1 / frameRate
        for (let i = 1; i <= 600; i++) {
            offer()
            assert.deepEqual(taken(), [i], `at ${frameRate} pictures a second`)
            if (i / 60 >= next) {
                next += 1 / frameRate
                intake.done(microsOf(i))
            }
        }
        assert.equal(state.asked, 0)
    }
})

test('a transcoder that stands still gets no more pictures, and the device is asked for a keyframe with every second', () => {
    const {intake, state, offer, taken, started} = intakeAt60()
    started()
    const numbers = []
    // 1.1 s in which it returns nothing.
    for (let i = 1; i <= 66; i++) {
        offer()
        numbers.push(...taken())
    }
    // Six, and no more: its queue would lose all of them with the ninth.
    assert.deepEqual(numbers, [1, 2, 3, 4, 5, 6])
    assert.equal(state.asked, 0)
    offer()
    assert.deepEqual(taken(), [])
    assert.equal(state.asked, 1)
    // The pictures that wait stay: it may go on with them at any moment.
    assert.equal(intake.waiting.length, 61)
    assert.equal(intake.report(), null)

    // The keyframe takes their place and goes in although the transcoder is full: one that waits
    // for a keyframe returns nothing without it.
    offer()
    const keyframe = offer({key: true})
    assert.deepEqual(taken(), [keyframe])
    assert.deepEqual(intake.report(), {skipped: 62, asked: 1})
    // The pictures after it wait again, and after one more second the device is asked again.
    for (let i = 0; i < 58; i++) {
        offer()
        assert.deepEqual(taken(), [])
    }
    assert.equal(state.asked, 1)
    offer()
    assert.deepEqual(taken(), [])
    assert.equal(state.asked, 2)

    // It goes on: the pictures after the keyframe go in when their turn comes.
    intake.done(microsOf(keyframe))
    assert.deepEqual(taken(), [keyframe + 1, keyframe + 2, keyframe + 3])
    assert.equal(intake.report(), null)
})

test('a transcoder that needs more pictures than it gets is not counted any more after five seconds', () => {
    const {intake, state, offer, taken, started} = intakeAt60()
    started()
    // It returns a picture only when ten later ones are in. The device sends its keyframe every two seconds.
    const held = []
    const numbers = []
    let offered = 1
    const next = () => {
        const sent = offer({key: offered++ % 120 === 0})
        const got = taken()
        numbers.push(...got)
        held.push(...got)
        while (held.length > 10) {
            intake.done(microsOf(held.shift()))
        }
        return {sent, got}
    }
    let last
    while (intake.counting) {
        last = next()
    }
    // Five seconds after it filled up, a tenth of a second into the stream.
    assert.equal(Math.round(state.now), 5183)
    assert.equal(state.asked > 3, true)
    // Until then it got the six it was full with and the keyframes, and now all that came after the last one.
    assert.deepEqual(numbers.slice(0, 8), [1, 2, 3, 4, 5, 6, 120, 240])
    assert.deepEqual(last.got, Array.from({length: last.sent - 240}, (_, i) => 241 + i))
    // From here on every picture goes in as it comes.
    const asked = state.asked
    for (let i = 0; i < 300; i++) {
        const {sent, got} = next()
        assert.deepEqual(got, [sent])
    }
    assert.equal(state.asked, asked)
    assert.equal(intake.counting, false)
})

test('after a picture lost on the way the next ones stay out until a keyframe', () => {
    const {intake, state, offer, taken, started} = intakeAt60()
    started()
    for (let i = 1; i <= 8; i++) {
        offer()
    }
    assert.deepEqual(taken(), [1, 2, 3, 4, 5, 6])
    state.lost = 1
    offer()
    offer()
    assert.equal(state.asked, 1)
    const keyframe = offer({key: true})
    offer()
    // What waited came before the lost picture and is whole.
    intake.done(microsOf(6))
    assert.deepEqual(taken(), [7, 8, keyframe, keyframe + 1])
    // A keyframe that follows a lost picture needs nothing.
    state.lost = 2
    const next = offer({key: true})
    assert.deepEqual(taken(), [next])
    assert.equal(state.asked, 1)
})

test('a device that sends no keyframe is not waited for longer than three seconds', () => {
    const {intake, state, offer, taken, started} = intakeAt60()
    started()
    state.lost = 1
    const admitted = Array.from({length: 200}, () => {
        const mine = offer()
        const numbers = taken()
        numbers.forEach(number => intake.done(microsOf(number)))
        return numbers.includes(mine)
    })
    assert.equal(admitted.slice(0, 179).some(Boolean), false)
    assert.equal(admitted.slice(181).every(Boolean), true)
})

test('pictures lost before the stream is read do not count', () => {
    const state = {lost: 7}
    const intake = new TranscoderIntake({lostPictures: () => state.lost, now: () => 0})
    const unit = {timestamp: 5, isKeyFrame: false}
    intake.offer(unit)
    assert.equal(intake.take(), unit)
})

test('a transcoder with timestamps of its own is left alone', () => {
    const {intake, state, offer, taken} = intakeAt60()
    offer({key: true})
    taken()
    for (let i = 0; i < 5; i++) {
        intake.done(undefined)
    }
    for (let i = 1; i <= 200; i++) {
        offer()
        assert.deepEqual(taken(), [i])
    }
    assert.equal(state.asked, 0)
    assert.equal(intake.inside.length, 0)
})

test('the stream clock may wrap around', () => {
    const intake = new TranscoderIntake({now: () => 0})
    intake.offer({timestamp: 0xffffff00, isKeyFrame: true})
    intake.take()
    intake.done(0)
    intake.offer({timestamp: (0xffffff00 + TICKS) >>> 0, isKeyFrame: false})
    intake.take()
    assert.equal(intake.inside.at(-1).micros, microsOf(1))
})

// A stream whose transcoder returns the first picture and from then on only what the test releases.
// `pictures` come at once; further ones when the test sends them.
async function busyMacStream(pictures) {
    const {loadModules} = fakeModules()
    const modules = await loadModules()
    const stream = {received: [], keyframesAsked: 0, release: null, now: 0}
    const sent = []
    let sentMore = () => {}
    const unit = (index, isKeyFrame = false) =>
        ({nals: [Buffer.from(isKeyFrame ? IDR : SLICE)], isKeyFrame, timestamp: index * TICKS, size: IPHONE_SIZE})
    stream.send = (index, isKeyFrame = false) => {
        sent.push(unit(index, isKeyFrame))
        sentMore()
    }
    const afterOutput = Promise.withResolvers()
    modules.ScreenStreamCapture.start = async() => ({
        accessUnits: async function* () {
            yield unit(0, true)
            await afterOutput.promise
            for (const [index, isKeyFrame] of pictures) {
                yield unit(index, isKeyFrame)
            }
            for (;;) {
                while (sent.length) {
                    yield sent.shift()
                }
                await new Promise(resolve => {
                    sentMore = resolve
                })
            }
        },
        requestKeyFrame: async() => {
            stream.keyframesAsked += 1
            return true
        },
        stop: async() => {}
    })
    modules.transcode = (source, options, signal) => (async function* () {
        const iterator = source[Symbol.asyncIterator]()
        stream.received.push((await iterator.next()).value.timestamp / TICKS)
        yield {track: 'video', data: annexB(SPS, PPS, IDR), isKeyFrame: true, timestampMicros: 0}
        ;(async() => {
            for (;;) {
                const next = await iterator.next()
                if (next.done) {
                    return
                }
                stream.received.push(next.value.timestamp / TICKS)
            }
        })()
        for (;;) {
            const released = Promise.withResolvers()
            stream.release = released.resolve
            const index = await Promise.race([
                released.promise,
                new Promise(resolve => signal.addEventListener('abort', () => resolve(null), {once: true}))
            ])
            if (index === null) {
                return
            }
            yield {track: 'video', data: annexB(P_FRAME), isKeyFrame: false, timestampMicros: microsOf(index)}
        }
    })()
    stream.capture = new IosNativeH264Capture({serial: 'udid-27', nativeFrameRate: 60}, {
        loadModules: async() => modules,
        now: () => stream.now
    })
    await stream.capture.start()
    afterOutput.resolve()
    stream.settle = () => new Promise(resolve => setTimeout(resolve, 20))
    await stream.settle()
    return stream
}

test('pictures that a busy Mac hands over at once reach the transcoder six at a time', async() => {
    const stream = await busyMacStream(Array.from({length: 12}, (_, i) => [i + 1, false]))
    assert.deepEqual(stream.received, [0, 1, 2, 3, 4, 5, 6])

    stream.release(3)
    await stream.settle()
    assert.deepEqual(stream.received, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    stream.release(9)
    await stream.settle()
    assert.deepEqual(stream.received, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    assert.equal(stream.keyframesAsked, 0)
    stream.capture.stop()
})

test('a transcoder that is too slow gets the keyframe asked of the device in place of the pictures that wait', async() => {
    const stream = await busyMacStream(Array.from({length: 20}, (_, i) => [i + 1, false]))
    assert.deepEqual(stream.received, [0, 1, 2, 3, 4, 5, 6])

    // It returns a picture every 190 ms, and holds three of them while others wait that long.
    for (const index of [1, 2, 3, 4]) {
        stream.now += 190
        stream.release(index)
        await stream.settle()
    }
    assert.deepEqual(stream.received, [0, 1, 2, 3, 4, 5, 6, 7])
    assert.equal(stream.keyframesAsked, 0)

    // The others still wait when the next pictures come, and no fewer of them: the device is asked
    // for a keyframe.
    stream.send(21)
    await stream.settle()
    assert.equal(stream.keyframesAsked, 0)
    stream.now += 100
    stream.send(22)
    await stream.settle()
    assert.equal(stream.keyframesAsked, 1)

    // Until it comes the pictures go on in their turn.
    stream.now += 90
    stream.release(5)
    await stream.settle()
    assert.deepEqual(stream.received, [0, 1, 2, 3, 4, 5, 6, 7, 8])

    // The keyframe takes the place of those that still wait.
    stream.now += 30
    stream.send(23, true)
    stream.send(24)
    await stream.settle()
    assert.deepEqual(stream.received, [0, 1, 2, 3, 4, 5, 6, 7, 8, 23, 24])
    assert.equal(stream.keyframesAsked, 1)
    stream.capture.stop()
})

test('a transcoder that stands still gets a keyframe asked of the device after a second', async() => {
    const stream = await busyMacStream(Array.from({length: 20}, (_, i) => [i + 1, false]))
    assert.deepEqual(stream.received, [0, 1, 2, 3, 4, 5, 6])

    // The device goes on with a picture every 50 ms.
    for (let index = 21; index <= 41; index++) {
        stream.now = (index - 20) * 50
        stream.send(index)
        await stream.settle()
        assert.deepEqual(stream.received, [0, 1, 2, 3, 4, 5, 6], `after ${stream.now} ms`)
        assert.equal(stream.keyframesAsked, stream.now > 1000 ? 1 : 0, `after ${stream.now} ms`)
    }

    // The keyframe goes in although the transcoder is full, and the pictures after it once it is returned.
    stream.now += 50
    stream.send(42, true)
    stream.send(43)
    await stream.settle()
    assert.deepEqual(stream.received, [0, 1, 2, 3, 4, 5, 6, 42])
    stream.release(42)
    await stream.settle()
    assert.deepEqual(stream.received, [0, 1, 2, 3, 4, 5, 6, 42, 43])
    assert.equal(stream.keyframesAsked, 1)
    stream.capture.stop()
})

test('the stream ends with its source and reports what the source failed with', async() => {
    const {loadModules} = fakeModules()
    const modules = await loadModules()
    modules.ScreenStreamCapture.start = async() => ({
        accessUnits: async function* () {
            yield {nals: [Buffer.from(IDR)], isKeyFrame: true, timestamp: 0, size: IPHONE_SIZE}
            yield {nals: [Buffer.from(SLICE)], isKeyFrame: false, timestamp: TICKS, size: IPHONE_SIZE}
            throw new Error('tunnel closed')
        },
        stop: async() => {}
    })
    const received = []
    modules.transcode = (source) => (async function* () {
        for await (const unit of source) {
            received.push(unit.timestamp)
            yield {track: 'video', data: annexB(SPS, PPS, IDR), isKeyFrame: true, timestampMicros: microsOf(received.length - 1)}
        }
    })()
    const capture = new IosNativeH264Capture({serial: 'udid-27'}, {loadModules: async() => modules})
    const failed = new Promise(resolve => capture.once('error', resolve))
    await capture.start()

    assert.match((await failed).message, /tunnel closed/)
    assert.deepEqual(received, [0, TICKS])
})

test('skipped pictures are reported in one line', async() => {
    const capture = new IosNativeH264Capture({serial: 'udid-27'})
    const warnings = []
    capture.on('warning', warning => warnings.push(warning.message))
    capture.intake = {done() {}, report: () => ({skipped: 14, asked: 2})}
    capture.onUnit({track: 'video', data: annexB(P_FRAME), isKeyFrame: false, timestampMicros: 1})
    capture.onUnit({track: 'video', data: annexB(P_FRAME), isKeyFrame: false, timestampMicros: 2})

    assert.deepEqual(warnings, ['The screen stream fell behind: 14 picture(s) skipped, 2 keyframe(s) asked of the device'])
})

test('a failed start tells the page what its user can do about it', () => {
    const call = new Error("CoreDevice 'com.apple.coredevice.feature.startmediastream' failed: " +
        'A phone or VoIP call is currently in progress on the device. [com.apple.dt.CoreDeviceError 9022]')
    assert.equal(failureReason(call), 'call_in_progress')
    assert.equal(failureReason(Object.assign(new Error('No RemoteXPC tunnel'), {code: NATIVE_STREAM_NO_TUNNEL})), 'no_tunnel')
    assert.equal(failureReason(new Error('No native screen frame within 10000 ms')), 'capture_failed')
    assert.equal(failureReason(new Error('failed [com.apple.dt.CoreDeviceError 90220]')), 'capture_failed')
})
