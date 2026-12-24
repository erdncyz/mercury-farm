import EventEmitter from 'node:events'
import {partitionAnnexBParameterSets} from './h264-capture.js'
import {withDeveloperImage} from '../util/apple-tv.js'
import {isTunnelTransportError, noTunnelError, restartTunnel} from '../util/ios-tunnel-control.js'

// iOS 27+ and tvOS 27+ stream the screen natively over CoreDevice (the backend of Xcode's
// device mirroring). appium-ios-remotexpc receives that HEVC stream through a
// RemoteXPC tunnel and @appium/media-proxy turns it into the H.264 the WebRTC
// transport already consumes. Both packages are optional dependencies.

export const NATIVE_STREAM_UNSUPPORTED = 'IOS_NATIVE_STREAM_UNSUPPORTED'
export {NATIVE_STREAM_NO_TUNNEL} from '../util/ios-tunnel-control.js'
const DEFAULT_FRAME_RATE = 30
const DEFAULT_BITRATE = 4000000
const DEFAULT_STARTUP_TIMEOUT_MS = 10000
const DEFAULT_STALL_TIMEOUT_MS = 10000
const DEFAULT_STALL_PROBE_TIMEOUT_MS = 5000
// The transcoder keeps eight pictures that wait for its decoder. A ninth empties that queue, and the
// screen then stands still until the device sends a keyframe of its own, up to two seconds later.
// A Mac that was busy for a moment hands over that many at once, so they wait here for their turn.
const MAX_PICTURES_IN_TRANSCODER = 6
// While it is behind it holds only what it works on: a keyframe that comes then has few old pictures
// before it. Fewer than three it is never full with, as it must return one of them.
const PICTURES_IN_SLOW_TRANSCODER = 3
// Not every picture comes out again: the frame rate limit and a failed decode leave none.
const PICTURE_FORGOTTEN_AFTER_MS = 1000
const INTAKE_RETRY_MS = 100
// A full transcoder that returns nothing stands still, on a Mac that has no time for it or while it
// opens its encoder again: the pictures wait, as more of them would only empty its queue. With every
// second of that the device is asked for a keyframe.
const TRANSCODER_SILENT_MS = 1000
// After this many seconds it does not work its pictures off in turn: it may need more of them than it
// was given, and is not counted any more.
const SILENT_SECONDS_LIMIT = 5
// Pictures that wait are caught up on. When the first of them has waited this long they are late, and
// a keyframe that comes takes their place. Behind a transcoder that does return pictures, and with no
// fewer of them waiting, it does not catch up: the device is asked for that keyframe. The pictures go
// on until it comes, late but moving.
const BEHIND_AFTER_MS = 150
const CATCHING_UP_CHECK_MS = 100
// A device answers within a second or so. Without a keyframe for longer the wait would only grow: the
// waiting pictures are dropped and the next ones stay out until a keyframe.
const MAX_PICTURE_WAIT_MS = 1500
// A request that comes soon after a keyframe the device leaves unanswered, so it is asked again
// for as long as the keyframe is missing.
const KEYFRAME_REQUEST_SPACING_MS = 250
// The device sends a keyframe every two seconds unasked. Without one for longer it sends none at all,
// and a picture with faults is better than none.
const KEYFRAME_WAIT_LIMIT_MS = 3000
const SKIP_REPORT_INTERVAL_MS = 10000
// The clock of the device's stream, which the transcoder turns into the microseconds of its output.
const VIDEO_CLOCK_RATE = 24000

// The media-stream server lists the sessions it is streaming; while ours is
// among them, silence on the stream only means that the screen is still.
function isStreamRunning(status) {
    if (status?.running !== true) {
        return false
    }
    return !Array.isArray(status.sessions) || status.sessions.length > 0
}

const loadNativeStreamModules = async() => {
    const [remotexpc, mediaProxy] = await Promise.all([
        import('appium-ios-remotexpc'),
        import('@appium/media-proxy')
    ])
    return {
        Services: remotexpc.Services,
        ScreenStreamCapture: remotexpc.ScreenStreamCapture,
        transcode: mediaProxy.transcode
    }
}

// The device codes its screen into a slightly larger frame (e.g. a 1206x2624
// screen in 1216x2656) and reports the screen size with every picture
// (remotexpc's VideoAccessUnit.size). Cropping to it keeps the padding out of
// the video, so the viewer's touch coordinates match the screen. media-proxy
// wants positive even sizes; null means the whole frame.
export function displayCrop(size) {
    const even = value => Number.isInteger(value) && value >= 2 ? value - value % 2 : 0
    const width = even(size?.displayWidth)
    const height = even(size?.displayHeight)
    return width && height ? {width, height} : null
}

// Every coded slice ends with the DisplayService trailer, escaped like the slice:
// [coded w:16][coded h:16] 00 00 00 00 [display w:16][display h:16] 03 before
// emulation prevention. remotexpc (and media-proxy's fallback) only match the
// escaping of sizes without a zero low byte, so pictures the device scales down
// during fast motion to e.g. 720x1280 arrive without a size. media-proxy then
// treats them as full frames and the smaller picture smears in the top-left.
const TRAILER_BYTES = 13
const MAX_TRAILER_DIMENSION = 16384

function trailerOf(nal) {
    if (nal.length <= TRAILER_BYTES + 2 || ((nal[0] >> 1) & 0x3f) >= 32 || nal[nal.length - 1] !== 3) {
        return null
    }
    const raw = []
    let start = nal.length
    // Walk back from the end; a 03 after 00 00 is emulation prevention, not data.
    for (let i = nal.length - 1; i >= 2 && raw.length < TRAILER_BYTES; i--) {
        if (i < nal.length - 1 && nal[i] === 3 && nal[i - 1] === 0 && nal[i - 2] === 0) {
            continue
        }
        raw.unshift(nal[i])
        start = i
    }
    if (raw.length < TRAILER_BYTES || raw.slice(4, 8).some(byte => byte !== 0)) {
        return null
    }
    const word = index => raw[index] << 8 | raw[index + 1]
    const size = {codedWidth: word(0), codedHeight: word(2), displayWidth: word(8), displayHeight: word(10)}
    return Object.values(size).every(value => value > 0 && value <= MAX_TRAILER_DIMENSION) ? {size, start} : null
}

export function withPictureSize(unit) {
    if (unit?.size || !Array.isArray(unit?.nals)) {
        return unit
    }
    for (let index = unit.nals.length - 1; index >= 0; index--) {
        const nal = unit.nals[index]
        if (!nal?.length || ((nal[0] >> 1) & 0x3f) >= 32) {
            continue
        }
        const trailer = trailerOf(nal)
        if (!trailer) {
            return unit
        }
        const nals = unit.nals.slice()
        nals[index] = nal.subarray(0, trailer.start)
        return {...unit, nals, size: trailer.size}
    }
    return unit
}

// Hands the device's pictures to the transcoder at the pace it takes them. Pictures also arrive late
// and many at once, from a Mac that was busy for a moment or from the device itself: they wait here
// and none is lost. When the transcoder does not catch up, the device is asked for a keyframe. Until it
// comes the pictures go on, because a screen that moves late is better than one that stands still, and
// the keyframe then takes the place of those that still wait: it builds on none of them. A transcoder
// that returns nothing at all gets no more pictures, as its queue loses all of them with one too many,
// but a keyframe with every second. After a picture that got lost on its way the next ones stay out
// until a keyframe, because they build on the lost one.
export class TranscoderIntake {
    constructor({requestKeyFrame, lostPictures = () => 0, frameRate = 60, now = () => performance.now()} = {}) {
        this.requestKeyFrame = requestKeyFrame
        this.lostPictures = lostPictures
        this.now = now
        // The transcoder returns one picture for this much of the device's time and leaves out the others.
        this.outputEveryMicros = 1000000 / frameRate
        this.waiting = []
        this.inside = []
        this.recent = []
        this.ticks = 0
        this.lastTimestamp = null
        this.lost = Number(lostPictures()) || 0
        this.keyframeWantedSince = null
        // Pictures are counted only once the transcoder's output has been matched to them and it has
        // caught up: while its encoder opens it rightly holds many more, and an output that carries
        // other timestamps says nothing about what is inside.
        this.counting = false
        this.fullSince = null
        this.fullSeenAt = 0
        this.unmatched = 0
        this.returnedAt = -Infinity
        // Held to fewer while it is behind only once it has returned a picture with fewer inside: one
        // that needs more before it returns the next would never return it.
        this.shallow = false
        // The seconds for which it has been full and has returned nothing.
        this.silentFor = 0
        this.trend = {at: -Infinity, behind: false, waiting: 0, stuck: false}
        this.askedAt = -Infinity
        this.skipped = 0
        this.asked = 0
    }

    /** A picture arrived from the device. */
    offer(unit) {
        const now = this.now()
        if (this.lastTimestamp !== null) {
            this.ticks += (unit.timestamp - this.lastTimestamp) | 0
        }
        this.lastTimestamp = unit.timestamp
        const micros = Math.max(0, Math.round(this.ticks * 1000000 / VIDEO_CLOCK_RATE))

        const lost = Number(this.lostPictures()) || 0
        if (lost !== this.lost) {
            // The pictures that wait came before the lost one and are whole.
            this.lost = lost
            this.keyframeWantedSince ??= now
        }
        // By the time they waited here and not by their age: pictures that arrive late are all there
        // is to show.
        const waited = this.waiting.length ? now - this.waiting[0].at : 0
        if (waited > MAX_PICTURE_WAIT_MS) {
            this.skipped += this.waiting.length
            this.waiting = []
            this.keyframeWantedSince ??= now
        }
        if (this.keyframeWantedSince !== null && !unit.isKeyFrame &&
            now - this.keyframeWantedSince < KEYFRAME_WAIT_LIMIT_MS) {
            this.skipped += 1
            this.ask(now)
            return
        }
        this.keyframeWantedSince = null
        const behind = this.behind(now)
        if (now - this.trend.at >= CATCHING_UP_CHECK_MS) {
            // Behind then and now, with no fewer pictures waiting: it does not catch up.
            const stuck = behind && this.trend.behind && this.waiting.length >= this.trend.waiting
            this.trend = {at: now, behind, waiting: this.waiting.length, stuck}
        }
        if (unit.isKeyFrame && this.late(now)) {
            this.skipped += this.waiting.length
            this.waiting = []
        }
        else if (behind && this.trend.stuck) {
            this.ask(now)
        }
        this.waiting.push({unit, micros, at: now})
    }

    /** Whether the pictures that wait have done so for long. */
    late(now) {
        return this.waiting.length > 0 && now - this.waiting[0].at > BEHIND_AFTER_MS
    }

    /** Late behind a transcoder that has returned a picture since: it is slow, and does not stand still. */
    behind(now) {
        return this.late(now) && this.returnedAt > this.waiting[0].at
    }

    ask(now) {
        if (now - this.askedAt >= KEYFRAME_REQUEST_SPACING_MS) {
            this.askedAt = now
            this.asked += 1
            this.requestKeyFrame?.()
        }
    }

    /** The next picture for the transcoder, or null while it has no room or nothing waits. */
    take() {
        const now = this.now()
        // Pictures that left no output are forgotten. Not those of a transcoder that stands still or
        // has just gone on: it still holds them, and more would empty its queue.
        const idle = !this.silentFor && this.fullSince === null && now - this.returnedAt > PICTURE_FORGOTTEN_AFTER_MS
        while (idle && this.inside.length && now - this.inside[0].at > PICTURE_FORGOTTEN_AFTER_MS) {
            this.inside.shift()
        }
        const limit = this.shallow && this.behind(now) ? PICTURES_IN_SLOW_TRANSCODER : MAX_PICTURES_IN_TRANSCODER
        // Full only with pictures of which it must return one: it says nothing about those it leaves out.
        // Their times are rounded to a microsecond, which is given away here.
        let full = this.counting && this.inside.length >= limit &&
            this.inside.at(-1).micros - this.inside[0].micros + 1 >= 2 * this.outputEveryMicros
        if (!full) {
            this.fullSince = null
        }
        else {
            // Time in which nobody looked does not count: this process may have stood still itself.
            if (this.fullSince === null || now - this.fullSeenAt > 2 * INTAKE_RETRY_MS) {
                this.fullSince = now
            }
            this.fullSeenAt = now
            if (now - this.fullSince > TRANSCODER_SILENT_MS) {
                this.fullSince = now
                this.silentFor += 1
                this.shallow = false
                if (this.silentFor < SILENT_SECONDS_LIMIT) {
                    this.ask(now)
                }
                else {
                    // From here on it gets its pictures as they come, until it has caught up again.
                    this.counting = false
                    this.fullSince = null
                    this.silentFor = 0
                    full = false
                }
            }
        }
        // A keyframe does not wait for room. It is the one picture a full transcoder does not lose,
        // and one that waits for a keyframe returns nothing without it.
        if (!this.waiting.length || full && !this.waiting[0].unit.isKeyFrame) {
            return null
        }
        const {unit, micros} = this.waiting.shift()
        if (this.unmatched < 3) {
            this.inside.push({micros, at: now})
            this.recent.push(micros)
            if (this.recent.length > 256) {
                this.recent.shift()
            }
        }
        return unit
    }

    /** A picture came out of the transcoder. */
    done(micros) {
        if (this.unmatched >= 3) {
            return
        }
        const index = this.inside.findIndex(picture => picture.micros === micros)
        if (index >= 0) {
            // With it went the older ones that left no picture.
            this.inside.splice(0, index + 1)
            this.unmatched = 0
            this.returnedAt = this.now()
            this.silentFor = 0
            if (this.inside.length < MAX_PICTURES_IN_TRANSCODER) {
                this.counting = true
            }
            if (this.inside.length < PICTURES_IN_SLOW_TRANSCODER) {
                this.shallow = true
            }
        }
        else if (!this.recent.includes(micros)) {
            // Not a timestamp from here: this transcoder counts time in another way.
            this.unmatched += 1
            if (this.unmatched >= 3) {
                this.counting = false
                this.inside = []
            }
        }
    }

    /** What was skipped since the last call, or null. */
    report() {
        if (!this.skipped) {
            return null
        }
        const report = {skipped: this.skipped, asked: this.asked}
        this.skipped = 0
        this.asked = 0
        return report
    }
}

export default class IosNativeH264Capture extends EventEmitter {
    constructor(options = {}, deps = {}) {
        super()
        this.options = options
        this.loadModules = deps.loadModules || loadNativeStreamModules
        this.restartTunnel = deps.restartTunnel || restartTunnel
        this.withDeveloperImage = deps.withDeveloperImage || withDeveloperImage
        this.now = deps.now
        this.stopRequested = false
        this.display = null
        this.capture = null
        this.abortController = null
        this.codecConfig = null
        this.stopped = false
        this.started = false
        this.startupFailure = null
        this.lastPacketAt = 0
        this.stallTimer = null
        this.probingStall = false
        this.intake = null
        this.wakeIntake = null
        this.skipsReportedAt = 0
    }

    get frameRate() {
        return Math.max(1, Math.min(60, Number(this.options.nativeFrameRate) || DEFAULT_FRAME_RATE))
    }

    get bitrate() {
        return Math.max(250000, Number(this.options.nativeBitrate) || DEFAULT_BITRATE)
    }

    async start() {
        this.stopRequested = false
        const serial = this.options.serial
        if (!serial) {
            throw new Error('iOS native screen stream requires a device UDID')
        }
        for (let attempt = 0; ; attempt++) {
            this.stopped = false
            this.startupFailure = null
            try {
                await this.open(serial)
                // The stream can fail between its first frame and this point.
                if (this.stopped) {
                    throw this.startupFailure || new Error('iOS native screen stream stopped during startup')
                }
                break
            }
            catch (error) {
                this.halt()
                // A stale tunnel resets every connection into it until it is recreated.
                if (attempt > 0 || this.stopRequested || !isTunnelTransportError(error)) {
                    throw error
                }
                this.emit('warning', new Error(`Recreating the RemoteXPC tunnel after "${error.message}"`))
                try {
                    await this.restartTunnel(serial, {reason: error.message})
                }
                catch (restartError) {
                    throw new Error(`${error.message}; ${restartError.message}`, {cause: error})
                }
                if (this.stopRequested) {
                    throw new Error('iOS native screen stream stopped during startup')
                }
            }
        }
        this.started = true
        this.startStallTimer()
        return {name: serial, width: 0, height: 0}
    }

    async open(serial) {
        let modules
        try {
            modules = await this.loadModules()
        }
        catch (error) {
            throw new Error(`iOS native screen stream packages are not installed: ${error.message}`)
        }
        this.throwIfStopped()

        try {
            const start = () => modules.Services.startDisplayService(serial)
            this.display = await (this.options.tv ? this.withDeveloperImage(serial, start) : start())
        }
        catch (error) {
            // remotexpc's TunnelAvailabilityError: the tunnel is not installed or not running.
            throw error?.code === 'ERR_TUNNEL_AVAILABILITY' ? noTunnelError(error, this.options.tv) : error
        }
        this.throwIfStopped()
        if (!await this.display.isStreamingSupported()) {
            const error = new Error('Device does not support native screen streaming (requires iOS or tvOS 27 or later)')
            error.code = NATIVE_STREAM_UNSUPPORTED
            throw error
        }
        this.throwIfStopped()

        this.capture = await modules.ScreenStreamCapture.start(this.display, {displayId: 1})
        this.throwIfStopped()

        const firstFrame = Promise.withResolvers()
        this.once('frame', firstFrame.resolve)
        this.once('failed', firstFrame.reject)
        const startupTimeoutMs = Math.max(1000, Number(this.options.nativeStartupTimeoutMs) || DEFAULT_STARTUP_TIMEOUT_MS)
        const timer = setTimeout(
            () => firstFrame.reject(new Error(`No native screen frame within ${startupTimeoutMs} ms`)),
            startupTimeoutMs
        )
        this.abortController = new AbortController()
        this.pump(this.transcode(modules.transcode, this.capture.accessUnits(), this.abortController.signal))
        try {
            await firstFrame.promise
        }
        finally {
            clearTimeout(timer)
            this.removeAllListeners('frame')
            this.removeAllListeners('failed')
        }
        this.throwIfStopped()
    }

    throwIfStopped() {
        if (this.stopped) {
            throw new Error('iOS native screen stream stopped during startup')
        }
    }

    // The crop comes from the first picture, so the transcoder starts with it.
    async* transcode(transcode, accessUnits, signal) {
        const iterator = accessUnits[Symbol.asyncIterator]()
        const first = await iterator.next()
        if (first.done) {
            return
        }
        const firstUnit = withPictureSize(first.value)
        const crop = displayCrop(firstUnit.size)
        const capture = this.capture
        const intake = this.intake = new TranscoderIntake({
            requestKeyFrame: () => {
                // Never rejects for the device: a request that cannot be sent is tried again with the next picture.
                Promise.resolve().then(() => capture?.requestKeyFrame?.()).catch(() => {})
            },
            lostPictures: () => capture?.stats?.accessUnitsDropped,
            frameRate: this.frameRate,
            ...(this.now && {now: this.now})
        })
        // The pictures are read as they come and wait in the intake for the transcoder.
        const source = {ended: false, error: null}
        const wake = () => this.wakeIntake?.()
        const woken = () => new Promise(resolve => {
            this.wakeIntake = resolve
        })
        const read = async() => {
            try {
                for (;;) {
                    const next = await iterator.next()
                    if (next.done) {
                        return
                    }
                    intake.offer(next.value)
                    wake()
                }
            }
            catch (error) {
                source.error = error
            }
            finally {
                source.ended = true
                wake()
            }
        }
        signal?.addEventListener('abort', wake, {once: true})
        const units = (async function* () {
            try {
                intake.offer(firstUnit)
                intake.take()
                yield firstUnit
                read()
                while (!signal?.aborted) {
                    const next = woken()
                    const unit = intake.take()
                    if (unit) {
                        yield withPictureSize(unit)
                    }
                    else if (source.error) {
                        throw source.error
                    }
                    else if (source.ended && !intake.waiting.length) {
                        return
                    }
                    else {
                        // A transcoder that returns no picture for those it holds is tried again.
                        const retry = intake.waiting.length ? setTimeout(wake, INTAKE_RETRY_MS) : null
                        await next
                        clearTimeout(retry)
                    }
                }
            }
            finally {
                // Not awaited: an idle source may only settle with its next unit.
                Promise.resolve(iterator.return?.()).catch(() => {})
            }
        })()
        yield* transcode(units, {
            codec: 'h264',
            fps: this.frameRate,
            bitrate: this.bitrate,
            videoClockRate: VIDEO_CLOCK_RATE,
            ...(crop && {crop})
        }, signal)
    }

    async pump(units) {
        try {
            for await (const unit of units) {
                if (this.stopped) {
                    return
                }
                if (unit.track === 'video') {
                    this.onUnit(unit)
                }
            }
            if (!this.stopped) {
                this.fail(new Error('iOS native screen stream ended'))
            }
        }
        catch (error) {
            if (!this.stopped) {
                this.fail(error)
            }
        }
    }

    onUnit(unit) {
        this.lastPacketAt = Date.now()
        this.intake?.done(unit.timestampMicros)
        // The transcoder has room again.
        this.wakeIntake?.()
        this.reportSkips()
        const pts = Number(process.hrtime.bigint() / 1000n)
        const partitioned = partitionAnnexBParameterSets(unit.data)
        if (partitioned.config.length &&
            (!this.codecConfig || !partitioned.config.equals(this.codecConfig))) {
            this.codecConfig = Buffer.from(partitioned.config)
            this.emit('packet', {data: this.codecConfig, config: true, keyframe: false, pts})
        }
        if (!partitioned.frame.length) {
            return
        }
        this.emit('packet', {data: partitioned.frame, keyframe: Boolean(unit.isKeyFrame), pts})
        this.emit('frame')
    }

    // One line for a busy stretch, not one for every picture.
    reportSkips() {
        if (this.lastPacketAt - this.skipsReportedAt < SKIP_REPORT_INTERVAL_MS) {
            return
        }
        const report = this.intake?.report()
        if (report) {
            this.skipsReportedAt = this.lastPacketAt
            this.emit('warning', new Error(`The screen stream fell behind: ${report.skipped} picture(s) skipped, ` +
                `${report.asked} keyframe(s) asked of the device`))
        }
    }

    startStallTimer() {
        const stallTimeoutMs = Math.max(3000, Number(this.options.nativeStallTimeoutMs) || DEFAULT_STALL_TIMEOUT_MS)
        this.stallTimer = setInterval(() => {
            if (!this.probingStall && Date.now() - this.lastPacketAt > stallTimeoutMs) {
                this.probeStall(stallTimeoutMs)
            }
        }, Math.min(1000, stallTimeoutMs))
        this.stallTimer.unref?.()
    }

    // The device sends nothing while its screen is still, for many seconds at
    // a time, so silence alone is not a failure. Its media-stream server,
    // reached through the same tunnel, tells a still screen from a dead stream.
    async probeStall(stallTimeoutMs) {
        const display = this.display
        const stalled = `iOS native screen stream stalled for ${stallTimeoutMs} ms`
        if (typeof display?.getMediaStreamServerStatus !== 'function') {
            this.fail(new Error(stalled))
            return
        }
        this.probingStall = true
        const probeTimeoutMs = Math.max(1000, Number(this.options.nativeStallProbeTimeoutMs) || DEFAULT_STALL_PROBE_TIMEOUT_MS)
        let timer = null
        try {
            const status = await Promise.race([
                display.getMediaStreamServerStatus(),
                new Promise((resolve, reject) => {
                    timer = setTimeout(() => reject(new Error(`no stream status within ${probeTimeoutMs} ms`)), probeTimeoutMs)
                })
            ])
            if (this.stopped || this.display !== display) {
                return
            }
            if (isStreamRunning(status)) {
                this.lastPacketAt = Date.now()
                return
            }
            this.fail(new Error(`${stalled} and the device reports no running stream`))
        }
        catch (error) {
            if (!this.stopped && this.display === display) {
                this.fail(new Error(`${stalled}: ${error.message}`))
            }
        }
        finally {
            clearTimeout(timer)
            this.probingStall = false
        }
    }

    fail(error) {
        if (this.stopped) {
            return
        }
        if (this.started) {
            this.emit('error', error)
        }
        else {
            this.startupFailure = error
            this.emit('failed', error)
        }
        this.halt()
    }

    // The native stream is independent from WDA; XCTest actions do not need it paused.
    pause() {}

    resume() {}

    stop() {
        this.stopRequested = true
        this.halt()
    }

    // Releases the stream; unlike stop(), start() may still retry afterwards.
    halt() {
        this.stopped = true
        clearInterval(this.stallTimer)
        this.stallTimer = null
        this.abortController?.abort()
        this.abortController = null
        const capture = this.capture
        const display = this.display
        this.capture = null
        this.display = null
        this.codecConfig = null
        this.intake = null
        Promise.resolve()
            .then(() => capture?.stop())
            .finally(() => display?.close())
            .catch(error => this.emit('warning', new Error(`iOS native screen stream cleanup failed: ${error.message}`)))
    }
}
