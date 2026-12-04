import assert from 'node:assert/strict'
import test from 'node:test'
import IosNativeH264Capture, {
    NATIVE_STREAM_SCALED,
    NATIVE_STREAM_UNSUPPORTED,
    readPictureTrailer
} from '../lib/units/ios-device/plugins/screen/native-h264-capture.js'

const startCode = Buffer.from([0, 0, 0, 1])
const annexB = (...nals) => Buffer.concat(nals.flatMap(nal => [startCode, Buffer.from(nal)]))
const SPS = [0x67, 1, 2]
const PPS = [0x68, 3]
const IDR = [0x65, 4, 5]
const P_FRAME = [0x41, 6]

function fakeModules({supported = true, units = [], endAfterUnits = false} = {}) {
    const calls = {display: null, transcodeOptions: null, captureStopped: false, displayClosed: false}
    const display = {
        isStreamingSupported: async() => supported,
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
                accessUnits: () => [],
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
    assert.deepEqual(calls.transcodeOptions, {codec: 'h264', fps: 60, bitrate: 6000000})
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

test('missing native stream packages reject startup', async() => {
    const capture = new IosNativeH264Capture({serial: 'udid'}, {
        loadModules: async() => {
            throw new Error('Cannot find package appium-ios-remotexpc')
        }
    })

    await assert.rejects(capture.start(), /packages are not installed/)
})

test('a native stream that ends right after its first frame rejects startup', async() => {
    const {loadModules} = fakeModules({
        units: [{track: 'video', data: annexB(SPS, PPS, IDR), isKeyFrame: true}],
        endAfterUnits: true
    })
    const capture = new IosNativeH264Capture({serial: 'udid-ends'}, {loadModules})

    await assert.rejects(capture.start(), /stream ended/)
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

// [coded w][coded h] 00 00 03 00 00 [display w][display h] 03, as sent by iOS 27 devices.
function pictureTrailer(width, height, displayWidth, displayHeight) {
    const trailer = Buffer.from([0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 3])
    trailer.writeUInt16BE(width, 0)
    trailer.writeUInt16BE(height, 2)
    trailer.writeUInt16BE(displayWidth, 9)
    trailer.writeUInt16BE(displayHeight, 11)
    return trailer
}

test('reads the coded and display size from a picture trailer', () => {
    const slice = Buffer.concat([Buffer.from([0x26, 0x01, 0xaf, 0x10]), pictureTrailer(1216, 2656, 1206, 2624)])

    assert.deepEqual(readPictureTrailer(slice), {width: 1216, height: 2656, displayWidth: 1206, displayHeight: 2624})
    assert.equal(readPictureTrailer(Buffer.from([0x26, 0x01, 0xaf, 0x10, 1, 2, 3])), null)
})

test('a device that scales its picture below the display size is rejected', async() => {
    const {loadModules} = fakeModules()
    const modules = await loadModules()
    const scaledKeyframe = {
        nals: [Buffer.concat([Buffer.from([0x28, 0x01, 0xaf]), pictureTrailer(1632, 2176, 1640, 2360)])],
        isKeyFrame: true
    }
    modules.ScreenStreamCapture.start = async() => ({
        accessUnits: async function* () {
            yield scaledKeyframe
        },
        stop: async() => {}
    })
    modules.transcode = (source) => (async function* () {
        for await (const unit of source) {
            yield {track: 'video', data: annexB(SPS, PPS, IDR), isKeyFrame: unit.isKeyFrame}
        }
    })()
    const capture = new IosNativeH264Capture({serial: 'udid-ipad'}, {loadModules: async() => modules})

    await assert.rejects(capture.start(), error => error.code === NATIVE_STREAM_SCALED)
})
