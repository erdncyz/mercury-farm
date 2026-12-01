import EventEmitter from 'node:events'
import IosH264Capture from './h264-capture.js'
import IosAvCaptureH264Capture from './avcapture-h264-capture.js'

export const CAPTURE_MODES = Object.freeze(['auto', 'avcapture', 'mjpeg'])
// USB mirroring is opt-in: enabling it re-enumerates the device on USB and
// briefly drops the usbmux tunnels to WDA.
export const DEFAULT_CAPTURE_MODE = 'mjpeg'
const AVCAPTURE_RETRY_COOLDOWN_MS = 60000
const avCaptureUnavailableUntil = new Map()

export function normalizeCaptureMode(value) {
    const mode = String(value || DEFAULT_CAPTURE_MODE).trim().toLowerCase()
    return CAPTURE_MODES.includes(mode) ? mode : DEFAULT_CAPTURE_MODE
}

// Auto mode tries USB mirroring first, with WDA MJPEG as the fallback when
// mirroring cannot start or fails during a session.
export default class IosScreenCapture extends EventEmitter {
    constructor(options = {}, captures = {}) {
        super()
        this.options = options
        this.AvCapture = captures.AvCapture || IosAvCaptureH264Capture
        this.MjpegCapture = captures.MjpegCapture || IosH264Capture
        this.mode = normalizeCaptureMode(options.captureMode)
        this.inner = null
        this.source = null
        this.stopped = false
        this.paused = false
        this.generation = 0
        this.fallbackPromise = null
    }

    shouldTryAvCapture() {
        if (this.mode === 'mjpeg') {
            return false
        }
        if (this.mode === 'avcapture') {
            return true
        }
        const until = avCaptureUnavailableUntil.get(this.options.serial) || 0
        return Date.now() >= until
    }

    async start() {
        const generation = ++this.generation
        this.stopped = false
        this.fallbackPromise = null
        if (this.shouldTryAvCapture()) {
            try {
                const info = await this.startInner(new this.AvCapture(this.options), 'avcapture', generation)
                avCaptureUnavailableUntil.delete(this.options.serial)
                return info
            }
            catch (error) {
                if (this.mode === 'avcapture' || this.stopped || generation !== this.generation) {
                    throw error
                }
                avCaptureUnavailableUntil.set(this.options.serial, Date.now() + AVCAPTURE_RETRY_COOLDOWN_MS)
                this.emit('warning', new Error(`Falling back to WDA MJPEG screen capture: ${error.message}`))
            }
        }
        return this.startInner(new this.MjpegCapture(this.options), 'mjpeg', generation)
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
            else if (source === 'avcapture' && this.mode === 'auto') {
                this.fallBackToMjpeg(error, generation)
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

    fallBackToMjpeg(error, generation) {
        if (this.fallbackPromise || this.stopped || generation !== this.generation) {
            return this.fallbackPromise
        }
        avCaptureUnavailableUntil.set(this.options.serial, Date.now() + AVCAPTURE_RETRY_COOLDOWN_MS)
        this.emit('warning', new Error(`Falling back to WDA MJPEG screen capture: ${error.message}`))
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

    stop() {
        this.stopped = true
        this.generation += 1
        this.detachInner()
    }
}
