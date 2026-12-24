import EventEmitter from 'node:events'
import IosH264Capture from './h264-capture.js'
import IosAvCaptureH264Capture from './avcapture-h264-capture.js'
import NativeCaptureProcess from './native-capture-process.js'
import {NATIVE_STREAM_UNSUPPORTED} from './native-h264-capture.js'
import IosAxeH264Capture from './axe-h264-capture.js'

export const CAPTURE_MODES = Object.freeze(['auto', 'native', 'avcapture', 'mjpeg'])
// The native stream (iOS 27+) falls back to WDA MJPEG on older devices or
// when no RemoteXPC tunnel is running. USB mirroring stays opt-in: enabling
// it re-enumerates the device on USB and briefly drops the usbmux tunnels.
export const DEFAULT_CAPTURE_MODE = 'native'
const SOURCES_BY_MODE = Object.freeze({
    auto: ['native', 'avcapture', 'mjpeg'],
    native: ['native', 'mjpeg'],
    avcapture: ['avcapture'],
    mjpeg: ['mjpeg']
})
const SOURCE_LABELS = Object.freeze({
    native: 'native screen stream',
    avcapture: 'USB mirroring',
    mjpeg: 'WDA MJPEG',
    axe: 'AXe'
})
const RETRY_COOLDOWN_MS = 60000
const sourceUnavailableUntil = {native: new Map(), avcapture: new Map(), axe: new Map()}

export function normalizeCaptureMode(value) {
    const mode = String(value || DEFAULT_CAPTURE_MODE).trim().toLowerCase()
    return CAPTURE_MODES.includes(mode) ? mode : DEFAULT_CAPTURE_MODE
}

// Tries each source of the mode in order and falls back to the next one when a
// source cannot start. A source that fails mid-session is replaced by WDA MJPEG.
export default class IosScreenCapture extends EventEmitter {
    constructor(options = {}, captures = {}) {
        super()
        this.options = options
        this.NativeCapture = captures.NativeCapture || NativeCaptureProcess
        this.AvCapture = captures.AvCapture || IosAvCaptureH264Capture
        this.MjpegCapture = captures.MjpegCapture || IosH264Capture
        this.AxeCapture = captures.AxeCapture || IosAxeH264Capture
        this.mode = normalizeCaptureMode(options.captureMode)
        this.inner = null
        this.source = null
        this.stopped = false
        this.paused = false
        this.generation = 0
        this.fallbackPromise = null
    }

    // Explicit avcapture mode surfaces its failures instead of falling back.
    get strict() {
        return this.mode === 'avcapture'
    }

    createCapture(source) {
        const Capture = {
            native: this.NativeCapture,
            avcapture: this.AvCapture,
            mjpeg: this.MjpegCapture,
            axe: this.AxeCapture
        }[source]
        return new Capture(this.options)
    }

    isSourceAvailable(source) {
        if (source === 'mjpeg' || this.strict) {
            return true
        }
        if (source === 'native' && this.options.lacksNativeStream) {
            return false
        }
        return Date.now() >= (sourceUnavailableUntil[source].get(this.options.serial) || 0)
    }

    markSourceUnavailable(source, error) {
        if (source === 'mjpeg') {
            return
        }
        // The iOS version of a connected device cannot change, so an
        // unsupported device is not retried for the lifetime of the worker.
        const until = error?.code === NATIVE_STREAM_UNSUPPORTED ? Infinity : Date.now() + RETRY_COOLDOWN_MS
        sourceUnavailableUntil[source].set(this.options.serial, until)
    }

    async start() {
        const generation = ++this.generation
        this.stopped = false
        this.fallbackPromise = null
        // WDA sees only the outer screen of a foldable simulator, so AXe
        // captures it whatever the mode; WDA MJPEG remains the fallback.
        const modeSources = this.options.isSimulator && this.options.foldable ? ['axe', 'mjpeg'] : SOURCES_BY_MODE[this.mode]
        const sources = modeSources.filter(source => this.isSourceAvailable(source))
        for (const [index, source] of sources.entries()) {
            try {
                const info = await this.startInner(this.createCapture(source), source, generation)
                if (source !== 'mjpeg') {
                    sourceUnavailableUntil[source].delete(this.options.serial)
                }
                return {...info, source}
            }
            catch (error) {
                const next = sources[index + 1]
                if (!next || this.strict || this.stopped || generation !== this.generation) {
                    throw error
                }
                this.markSourceUnavailable(source, error)
                const warning = new Error(`Falling back to ${SOURCE_LABELS[next]} screen capture: ${error.message}`)
                // Below iOS 27 there is no native stream: WDA is the normal path, not a problem.
                warning.expected = error?.code === NATIVE_STREAM_UNSUPPORTED
                this.emit('warning', warning)
            }
        }
        throw new Error('No iOS screen capture source is available')
    }

    async startInner(capture, source, generation) {
        if (this.stopped || generation !== this.generation) {
            capture.stop()
            throw new Error('iOS screen capture stopped during startup')
        }
        this.detachInner()
        this.inner = capture
        this.source = source
        let started = false
        let startupError = null
        const isCurrent = () => !this.stopped && generation === this.generation && this.inner === capture
        capture.on('packet', packet => {
            if (isCurrent()) {
                this.emit('packet', packet)
            }
        })
        capture.on('warning', warning => {
            if (isCurrent()) {
                this.emit('warning', warning)
            }
        })
        capture.on('error', error => {
            if (!isCurrent()) {
                return
            }
            // Some sources emit an error as well as rejecting start(). Let
            // start() select its fallback before exposing a terminal error.
            if (!started) {
                startupError = error
            }
            else if (source !== 'mjpeg' && !this.strict) {
                this.fallBackToMjpeg(source, error, generation)
            }
            else {
                this.emit('error', error)
            }
        })
        try {
            if (this.paused) {
                capture.pause()
            }
            const info = await capture.start()
            if (!isCurrent()) {
                throw new Error('iOS screen capture stopped during startup')
            }
            if (startupError) {
                throw startupError
            }
            started = true
            return info
        }
        catch (error) {
            if (this.inner === capture) {
                this.detachInner()
            }
            throw error
        }
    }

    fallBackToMjpeg(source, error, generation) {
        if (this.fallbackPromise || this.stopped || generation !== this.generation) {
            return this.fallbackPromise
        }
        this.markSourceUnavailable(source, error)
        const warning = new Error(`Falling back to WDA MJPEG screen capture: ${error.message}`)
        // Below iOS 27 there is no native stream: WDA is the normal path, not a problem.
        warning.expected = error?.code === NATIVE_STREAM_UNSUPPORTED
        this.emit('warning', warning)
        const fallback = this.startInner(new this.MjpegCapture(this.options), 'mjpeg', generation)
            .catch(fallbackError => {
                if (!this.stopped && generation === this.generation) {
                    this.emit('error', fallbackError)
                }
            })
            .finally(() => {
                if (this.fallbackPromise === fallback) {
                    this.fallbackPromise = null
                }
            })
        this.fallbackPromise = fallback
        return fallback
    }

    detachInner() {
        if (this.inner) {
            this.inner.removeAllListeners()
            this.inner.stop()
        }
        this.inner = null
        this.source = null
    }

    pause() {
        this.paused = true
        this.inner?.pause()
    }

    resume() {
        this.paused = false
        this.inner?.resume()
    }

    reopen() {
        this.inner?.reopen?.()
    }

    stop() {
        this.stopped = true
        this.generation += 1
        this.detachInner()
    }
}
