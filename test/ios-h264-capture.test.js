import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import EventEmitter from 'node:events'
import http from 'node:http'
import test from 'node:test'
import jpeg from 'jpeg-js'
import IosH264Capture, {
    encoderBinary,
    jpegDimensions,
    partitionAnnexBParameterSets
} from '../lib/units/ios-device/plugins/screen/h264-capture.js'
import {splitAnnexB} from '../lib/units/device/plugins/screen/webrtc.js'

function makeJpeg(width = 160, height = 240) {
    const data = Buffer.alloc(width * height * 4)
    for (let offset = 0; offset < data.length; offset += 4) {
        data[offset] = 32
        data[offset + 1] = 120
        data[offset + 2] = 220
        data[offset + 3] = 255
    }
    return jpeg.encode({data, width, height}, 70).data
}

test('accepts early WDA frames without letting bursts exceed the target rate', t => {
    const capture = new IosH264Capture({frameRate: 30})
    const frame = makeJpeg()
    const accepted = []
    let now = 0
    t.mock.method(Date, 'now', () => now)
    capture.process = {stdin: {writable: true}}
    capture.enqueueJpegFrame = () => accepted.push(now)
    for (now of [0, 31, 64, 67, 100, 112, 1000, 1001, 1033]) {
        capture.onJpegFrame(frame)
    }
    assert.deepEqual(accepted, [0, 31, 64, 100, 1000, 1033])
})

function encodeFrame(binary, frame, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
        const child = spawn(binary, ['500000', '10', '320'], {stdio: ['pipe', 'pipe', 'pipe']})
        let output = Buffer.alloc(0)
        let errors = ''
        const header = Buffer.alloc(4)
        header.writeUInt32BE(frame.length)
        const framedJpeg = Buffer.concat([header, frame])
        const frameTimer = setInterval(() => {
            if (child.stdin.writable) {
                child.stdin.write(framedJpeg)
            }
        }, 250)
        const timer = setTimeout(() => {
            clearInterval(frameTimer)
            child.kill('SIGKILL')
            reject(new Error(`Timed out waiting for VideoToolbox H.264 output: ${errors}`))
        }, timeoutMs)
        child.stderr.on('data', data => {
            errors += data
        })
        child.on('error', error => {
            clearTimeout(timer)
            clearInterval(frameTimer)
            reject(error)
        })
        child.stdout.on('data', data => {
            output = Buffer.concat([output, data])
            if (output.length < 5) return
            const length = output.readUInt32BE(1)
            if (output.length < 5 + length) return
            clearTimeout(timer)
            clearInterval(frameTimer)
            child.stdin.end()
            resolve({keyframe: output[0] === 1, data: output.subarray(5, 5 + length)})
        })
        child.on('exit', code => {
            if (code !== 0 && output.length < 5) {
                clearTimeout(timer)
                clearInterval(frameTimer)
                reject(new Error(`VideoToolbox helper exited with ${code}: ${errors}`))
            }
        })
        child.stdin.write(framedJpeg)
    })
}

test('reads JPEG dimensions without decoding the full frame', () => {
    const frame = makeJpeg(96, 144)
    assert.deepEqual(jpegDimensions(frame), {width: 96, height: 144})
    assert.equal(jpegDimensions(Buffer.from('not-a-jpeg')), null)
})

test('separates SPS and PPS from an iOS keyframe for WebCodecs configuration', () => {
    const startCode = Buffer.from([0, 0, 0, 1])
    const sps = Buffer.concat([startCode, Buffer.from([0x67, 0x42, 0xe0, 0x1e])])
    const pps = Buffer.concat([startCode, Buffer.from([0x68, 0xce, 0x06])])
    const idr = Buffer.concat([startCode, Buffer.from([0x65, 0x88, 0x84])])

    const result = partitionAnnexBParameterSets(Buffer.concat([sps, pps, idr]))

    assert.deepEqual(result.config, Buffer.concat([sps, pps]))
    assert.deepEqual(result.frame, idr)
})

test('publishes the initial iOS codec config before its keyframe', () => {
    const startCode = Buffer.from([0, 0, 0, 1])
    const sps = Buffer.concat([startCode, Buffer.from([0x67, 0x42, 0xe0, 0x1e])])
    const pps = Buffer.concat([startCode, Buffer.from([0x68, 0xce, 0x06])])
    const idr = Buffer.concat([startCode, Buffer.from([0x65, 0x88, 0x84])])
    const encoded = Buffer.concat([sps, pps, idr])
    const output = Buffer.alloc(5 + encoded.length)
    output[0] = 1
    output.writeUInt32BE(encoded.length, 1)
    encoded.copy(output, 5)

    const packets = []
    const capture = new IosH264Capture()
    capture.on('packet', packet => packets.push(packet))
    capture.onEncoderData(output)

    assert.equal(packets.length, 2)
    assert.equal(packets[0].config, true)
    assert.deepEqual(packets[0].data, Buffer.concat([sps, pps]))
    assert.equal(packets[1].keyframe, true)
    assert.deepEqual(packets[1].data, idr)
})

test('coalesces concurrent WDA screen-stall recovery and reopens MJPEG', async() => {
    let recoveryCalls = 0
    let closeCalls = 0
    let openCalls = 0
    const capture = new IosH264Capture({
        recoverScreenCapture: async() => {
            recoveryCalls += 1
            await new Promise(resolve => setTimeout(resolve, 10))
        }
    })
    capture.on('warning', () => {})
    capture.closeMjpegStream = () => {
        closeCalls += 1
    }
    capture.openMjpegStream = () => {
        openCalls += 1
    }

    const first = capture.recoverMjpegStream('test stall')
    const second = capture.recoverMjpegStream('duplicate stall')
    assert.equal(first, second)
    await first

    assert.equal(recoveryCalls, 1)
    assert.equal(closeCalls, 1)
    assert.equal(openCalls, 1)
    assert.equal(capture.recovering, false)
})

test('reports an unexpected successful encoder exit instead of leaving a dead stream', async() => {
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.stdin = Object.assign(new EventEmitter(), {writable: true, end() {}})
    child.kill = () => {}
    const capture = new IosH264Capture({}, {
        resolveBinary: async() => '/tmp/fake-ios-encoder',
        spawn: () => child
    })
    capture.openMjpegStream = () => {}
    const errors = []
    capture.on('error', error => errors.push(error))
    await capture.start()

    child.emit('exit', 0, null)

    assert.equal(errors.length, 1)
    assert.match(errors[0].message, /encoder exited \(0\)/)
    assert.equal(capture.stopped, true)
    assert.equal(capture.stallTimer, null)
})

test('a synchronous WDA recovery error is reported and releases the recovery lock', async() => {
    const failure = new Error('WDA tunnel is unavailable')
    const capture = new IosH264Capture({recoverScreenCapture: () => {throw failure}})
    const errors = []
    capture.on('error', error => errors.push(error))

    await capture.recoverMjpegStream('stalled source')

    assert.deepEqual(errors, [failure])
    assert.equal(capture.recovering, false)
    assert.equal(capture.stopped, true)
})

test('stopping before queued recovery does not restart WDA or reopen its source', async() => {
    let recoveryCalls = 0
    let openCalls = 0
    const capture = new IosH264Capture({recoverScreenCapture: () => {recoveryCalls += 1}})
    capture.openMjpegStream = () => {openCalls += 1}
    const recovery = capture.recoverMjpegStream('stalled source')

    capture.stop()
    await recovery

    assert.equal(recoveryCalls, 0)
    assert.equal(openCalls, 0)
})

test('paused and stopped sources do not accept stale JPEG frames', () => {
    const capture = new IosH264Capture()
    let queuedFrames = 0
    capture.enqueueJpegFrame = () => {queuedFrames += 1}
    capture.process = {stdin: {writable: true, end() {}}, once() {}, kill() {}}
    capture.lastSourceFrameAt = 123
    capture.pause()
    capture.onJpegFrame(makeJpeg())
    assert.equal(capture.lastSourceFrameAt, 123)
    assert.equal(queuedFrames, 0)

    capture.stop()
    capture.onJpegFrame(makeJpeg())
    assert.equal(capture.lastSourceFrameAt, 123)
    assert.equal(queuedFrames, 0)
})

test('pauses the MJPEG source during WDA actions without stopping the encoder', () => {
    let closeCalls = 0
    let openCalls = 0
    const capture = new IosH264Capture()
    capture.closeMjpegStream = () => {
        closeCalls += 1
    }
    capture.openMjpegStream = () => {
        openCalls += 1
    }

    capture.pause()
    capture.pause()
    assert.equal(capture.paused, true)
    assert.equal(capture.stopped, false)
    assert.equal(closeCalls, 1)

    capture.resume()
    capture.resume()
    assert.equal(capture.paused, false)
    assert.equal(openCalls, 1)
})

test('a WDA restarted elsewhere gets its stream reopened instead of a second restart', async t => {
    t.mock.timers.enable({apis: ['setInterval', 'Date']})
    let recoveries = 0
    let opens = 0
    const capture = new IosH264Capture({
        stallTimeoutMs: 5000,
        recoverScreenCapture: async() => {
            recoveries += 1
        }
    }, {resolveBinary: async() => 'encoder'})
    capture.on('warning', () => {})
    capture.spawnEncoder = () => {}
    capture.openMjpegStream = () => {
        opens += 1
        capture.frameStream = {}
    }
    await capture.start()

    // WDA dies, is back four seconds later, and needs a moment for a frame.
    t.mock.timers.tick(4000)
    capture.reopen()
    assert.equal(opens, 2)
    t.mock.timers.tick(4000)
    assert.equal(recoveries, 0)

    // Still no frame after a full timeout: that WDA is stuck after all.
    t.mock.timers.tick(2000)
    await capture.recoveryPromise
    assert.equal(recoveries, 1)

    capture.pause()
    const before = opens
    capture.reopen()
    assert.equal(opens, before)
    capture.stop()
})

test('closing the MJPEG source closes the WDA connection', async() => {
    const closed = Promise.withResolvers()
    const server = http.createServer((req, res) => {
        res.writeHead(200, {'Content-Type': 'multipart/x-mixed-replace; boundary=--BoundaryString'})
        res.write('--BoundaryString\r\n')
        req.socket.on('close', closed.resolve)
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const capture = new IosH264Capture({url: `http://127.0.0.1:${server.address().port}/`})
    const connected = Promise.withResolvers()
    server.once('request', connected.resolve)
    try {
        capture.openMjpegStream()
        await connected.promise
        capture.closeMjpegStream()
        await Promise.race([
            closed.promise,
            new Promise((resolve, reject) => setTimeout(() => reject(new Error('WDA MJPEG connection stayed open')), 2000))
        ])
    }
    finally {
        server.closeAllConnections()
        server.close()
    }
})

test('keeps only the newest JPEG while an encoder frame is in flight', () => {
    const writes = []
    const capture = new IosH264Capture()
    capture.process = {
        stdin: {
            writable: true,
            write(data) {
                writes.push(Buffer.from(data))
                return true
            }
        }
    }
    const first = Buffer.from('first-frame')
    const stale = Buffer.from('stale-frame')
    const newest = Buffer.from('newest-frame')

    capture.enqueueJpegFrame(first)
    capture.enqueueJpegFrame(stale)
    capture.enqueueJpegFrame(newest)

    assert.equal(writes.length, 1)
    assert.deepEqual(writes[0].subarray(4), first)
    assert.deepEqual(capture.pendingJpegFrame, newest)

    const encoded = Buffer.from([0, 0, 0, 1, 0x65, 0x01])
    const output = Buffer.alloc(5 + encoded.length)
    output[0] = 1
    output.writeUInt32BE(encoded.length, 1)
    encoded.copy(output, 5)
    capture.onEncoderData(output)

    assert.equal(writes.length, 2)
    assert.deepEqual(writes[1].subarray(4), newest)
    assert.equal(capture.pendingJpegFrame, null)
})

test('re-encodes a WDA JPEG frame as Annex-B H.264 with VideoToolbox', {timeout: 45000}, async() => {
    const frame = makeJpeg()
    const binary = await encoderBinary()
    const packet = await encodeFrame(binary, frame)
    const nalTypes = splitAnnexB(packet.data).map(nal => nal[0] & 0x1f)
    assert.equal(packet.keyframe, true)
    assert.ok(nalTypes.includes(7), `missing SPS in NAL types: ${nalTypes}`)
    assert.ok(nalTypes.includes(8), `missing PPS in NAL types: ${nalTypes}`)
    assert.ok(nalTypes.includes(5), `missing IDR in NAL types: ${nalTypes}`)
})

// Four flat quadrants, optionally turned clockwise, with an optional EXIF orientation.
function makeQuadrantJpeg({turn = 0, orientation} = {}) {
    const [w, h] = [160, 240]
    const [width, height] = turn % 180 ? [h, w] : [w, h]
    const colors = [[220, 30, 30], [30, 220, 30], [30, 30, 220], [220, 220, 30]]
    const data = Buffer.alloc(width * height * 4, 255)
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const [sx, sy] = {
                0: [x, y],
                90: [y, h - 1 - x],
                180: [w - 1 - x, h - 1 - y],
                270: [w - 1 - y, x]
            }[turn]
            data.set(colors[(sx < w / 2 ? 0 : 1) + (sy < h / 2 ? 0 : 2)], (y * width + x) * 4)
        }
    }
    const encoded = jpeg.encode({data, width, height}, 90).data
    if (!orientation) {
        return encoded
    }
    const exif = Buffer.from('ffe100224578696600004d4d002a00000008000101120003000000010000000000000000', 'hex')
    exif.writeUInt16BE(orientation, 28)
    return Buffer.concat([encoded.subarray(0, 2), exif, encoded.subarray(2)])
}

test('a landscape WDA frame is turned upright by its EXIF orientation', {timeout: 45000}, async() => {
    const binary = await encoderBinary()
    await Promise.all([[8, 270], [6, 90], [3, 180], [1, 0]].map(async([orientation, turn]) => {
        const [fromExif, upright] = await Promise.all([
            encodeFrame(binary, makeQuadrantJpeg({orientation})),
            encodeFrame(binary, makeQuadrantJpeg({turn}))
        ])
        assert.ok(fromExif.data.equals(upright.data), `EXIF orientation ${orientation}`)
    }))
})

test('a rejected JPEG releases the next queued frame with the real Swift encoder', {timeout: 45000}, async(t) => {
    const capture = new IosH264Capture()
    capture.openMjpegStream = () => {}
    t.after(() => capture.stop())
    const result = Promise.withResolvers()
    capture.on('error', result.reject)
    capture.on('packet', packet => {
        if (!packet.config) result.resolve(packet)
    })
    await capture.start()
    capture.enqueueJpegFrame(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
    capture.enqueueJpegFrame(makeJpeg())
    assert.equal((await result.promise).keyframe, true)
    assert.equal(capture.encoderRestarts, 0)
    assert.equal(capture.encoderFrameInFlight, false)
})

test('a wedged encoder restarts in place and ignores late packets before bounded fallback', async(t) => {
    t.mock.timers.enable({apis: ['Date', 'setInterval'], now: 1000})
    const children = []
    const errors = []
    const capture = new IosH264Capture({stallTimeoutMs: 3000}, {
        resolveBinary: async() => 'fake-encoder',
        spawn: () => {
            const child = Object.assign(new EventEmitter(), {
                stdout: new EventEmitter(), stderr: new EventEmitter(),
                stdin: Object.assign(new EventEmitter(), {writable: true, write: t.mock.fn(), end() {}}),
                kill: t.mock.fn()
            })
            children.push(child)
            return child
        }
    })
    capture.openMjpegStream = t.mock.fn()
    capture.on('error', error => errors.push(error))
    await capture.start()
    capture.enqueueJpegFrame(Buffer.from('lost'))
    capture.enqueueJpegFrame(Buffer.from('newest'))
    children[0].stdout.emit('data', Buffer.from([1, 0]))
    t.mock.timers.tick(2000)
    capture.onJpegFrame(Buffer.from('newest'))
    t.mock.timers.tick(1000)
    assert.equal(children.length, 2)
    assert.equal(children[0].kill.mock.callCount(), 1)
    assert.equal(children[1].stdin.write.mock.calls[0].arguments[0].subarray(4).toString(), 'newest')
    children[0].emit('exit', null, 'SIGKILL')
    children[0].stdout.emit('data', Buffer.from([2, 0, 0, 0, 0]))
    assert.equal(capture.encoderFrameInFlight, true)
    assert.equal(capture.output.length, 0)
    for (let i = 0; i < 6; i++) {
        capture.onJpegFrame(Buffer.from('fresh'))
        t.mock.timers.tick(1000)
    }
    assert.equal(children.length, 3)
    assert.equal(capture.openMjpegStream.mock.callCount(), 1)
    assert.equal(errors.length, 1)
    assert.equal(capture.stopped, true)
})
