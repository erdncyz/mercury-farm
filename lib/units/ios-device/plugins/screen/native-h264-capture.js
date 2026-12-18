import EventEmitter from 'node:events'
import {partitionAnnexBParameterSets} from './h264-capture.js'
import {isTunnelTransportError, restartTunnel} from '../util/ios-tunnel-control.js'

// iOS 27+ streams the screen natively over CoreDevice (the backend of Xcode's
// device mirroring). appium-ios-remotexpc receives that HEVC stream through a
// RemoteXPC tunnel and @appium/media-proxy turns it into the H.264 the WebRTC
// transport already consumes. Both packages are optional dependencies.

export const NATIVE_STREAM_UNSUPPORTED = 'IOS_NATIVE_STREAM_UNSUPPORTED'
export const NATIVE_STREAM_NO_TUNNEL = 'IOS_NATIVE_STREAM_NO_TUNNEL'
const DEFAULT_FRAME_RATE = 30
const DEFAULT_BITRATE = 4000000
const DEFAULT_STARTUP_TIMEOUT_MS = 10000
const DEFAULT_STALL_TIMEOUT_MS = 10000
const DEFAULT_STALL_PROBE_TIMEOUT_MS = 5000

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

export default class IosNativeH264Capture extends EventEmitter {
    constructor(options = {}, deps = {}) {
        super()
        this.options = options
        this.loadModules = deps.loadModules || loadNativeStreamModules
        this.restartTunnel = deps.restartTunnel || restartTunnel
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
            this.display = await modules.Services.startDisplayService(serial)
        }
        catch (error) {
            // remotexpc's TunnelAvailabilityError: the tunnel is not installed or not running.
            if (error?.code !== 'ERR_TUNNEL_AVAILABILITY') {
                throw error
            }
            const noTunnel = new Error(
                `No RemoteXPC tunnel for this device; run 'mercury ios-tunnel install' on the host (${error.message})`,
                {cause: error}
            )
            noTunnel.code = NATIVE_STREAM_NO_TUNNEL
            throw noTunnel
        }
        this.throwIfStopped()
        if (!await this.display.isStreamingSupported()) {
            const error = new Error('Device does not support native screen streaming (requires iOS 27 or later)')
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
        const units = (async function* () {
            try {
                yield firstUnit
                for (;;) {
                    const next = await iterator.next()
                    if (next.done) {
                        return
                    }
                    yield withPictureSize(next.value)
                }
            }
            finally {
                // Not awaited: an idle source may only settle with its next unit.
                Promise.resolve(iterator.return?.()).catch(() => {})
            }
        })()
        yield* transcode(units, {codec: 'h264', fps: this.frameRate, bitrate: this.bitrate, ...(crop && {crop})}, signal)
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
        Promise.resolve()
            .then(() => capture?.stop())
            .finally(() => display?.close())
            .catch(error => this.emit('warning', new Error(`iOS native screen stream cleanup failed: ${error.message}`)))
    }
}
