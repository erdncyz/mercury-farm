import EventEmitter from 'node:events'
import {partitionAnnexBParameterSets} from './h264-capture.js'

// iOS 27+ streams the screen natively over CoreDevice (the backend of Xcode's
// device mirroring). appium-ios-remotexpc receives that HEVC stream through a
// RemoteXPC tunnel and @appium/media-proxy turns it into the H.264 the WebRTC
// transport already consumes. Both packages are optional dependencies.

export const NATIVE_STREAM_UNSUPPORTED = 'IOS_NATIVE_STREAM_UNSUPPORTED'
export const NATIVE_STREAM_SCALED = 'IOS_NATIVE_STREAM_SCALED'
const DEFAULT_FRAME_RATE = 30
const DEFAULT_BITRATE = 4000000
const DEFAULT_STARTUP_TIMEOUT_MS = 10000
const DEFAULT_STALL_TIMEOUT_MS = 10000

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

// Each picture from the device ends with a trailer giving the coded size of the
// picture content and the display size: [w:2][h:2] 00 00 03 00 00 [w:2][h:2] 03
// (00 00 00 00 with emulation prevention). Some devices (e.g. iPad) start each
// GOP with content scaled below the display size and switch back to full size
// mid-GOP; that switch relies on Apple's receiver, so standard decoders drift
// and the picture smears until the next keyframe.
const TRAILER_LENGTH = 14
const TRAILER_MIDDLE = Buffer.from([0, 0, 3, 0, 0])

export function readPictureTrailer(nal) {
    if (!nal || nal.length <= TRAILER_LENGTH + 2) {
        return null
    }
    const trailer = nal.subarray(nal.length - TRAILER_LENGTH)
    if (!trailer.subarray(4, 9).equals(TRAILER_MIDDLE) || trailer[13] !== 3) {
        return null
    }
    return {
        width: trailer.readUInt16BE(0),
        height: trailer.readUInt16BE(2),
        displayWidth: trailer.readUInt16BE(9),
        displayHeight: trailer.readUInt16BE(11)
    }
}

export function isScaledPicture(nals) {
    const trailer = readPictureTrailer(nals?.[nals.length - 1])
    return Boolean(trailer) && (trailer.width < trailer.displayWidth || trailer.height < trailer.displayHeight)
}

export default class IosNativeH264Capture extends EventEmitter {
    constructor(options = {}, deps = {}) {
        super()
        this.options = options
        this.loadModules = deps.loadModules || loadNativeStreamModules
        this.display = null
        this.capture = null
        this.abortController = null
        this.codecConfig = null
        this.stopped = false
        this.started = false
        this.startupFailure = null
        this.lastPacketAt = 0
        this.stallTimer = null
    }

    get frameRate() {
        return Math.max(1, Math.min(60, Number(this.options.nativeFrameRate) || DEFAULT_FRAME_RATE))
    }

    get bitrate() {
        return Math.max(250000, Number(this.options.nativeBitrate) || DEFAULT_BITRATE)
    }

    async start() {
        this.stopped = false
        this.startupFailure = null
        const serial = this.options.serial
        if (!serial) {
            throw new Error('iOS native screen stream requires a device UDID')
        }
        try {
            await this.open(serial)
            // The stream can fail between its first frame and this point.
            if (this.stopped) {
                throw this.startupFailure || new Error('iOS native screen stream stopped during startup')
            }
        }
        catch (error) {
            this.stop()
            throw error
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

        this.display = await modules.Services.startDisplayService(serial)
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
        this.pump(modules.transcode(
            this.guardScaledPictures(this.capture.accessUnits()),
            {codec: 'h264', fps: this.frameRate, bitrate: this.bitrate},
            this.abortController.signal
        ))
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

    async* guardScaledPictures(accessUnits) {
        for await (const unit of accessUnits) {
            if (isScaledPicture(unit.nals)) {
                const error = new Error('Device scales its native screen stream, which standard decoders cannot follow')
                error.code = NATIVE_STREAM_SCALED
                throw error
            }
            yield unit
        }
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
            if (Date.now() - this.lastPacketAt > stallTimeoutMs) {
                this.fail(new Error(`iOS native screen stream stalled for ${stallTimeoutMs} ms`))
            }
        }, Math.min(1000, stallTimeoutMs))
        this.stallTimer.unref?.()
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
        this.stop()
    }

    // The native stream is independent from WDA; XCTest actions do not need it paused.
    pause() {}

    resume() {}

    stop() {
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
            .then(() => display?.close())
            .catch(error => this.emit('warning', new Error(`iOS native screen stream cleanup failed: ${error.message}`)))
    }
}
