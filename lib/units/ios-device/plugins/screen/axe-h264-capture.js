import {spawn} from 'node:child_process'
import IosH264Capture from './h264-capture.js'
import {AxeClient, findAxe, rawFrameParser} from '../util/axe.js'
import {simulatorEvents} from '../util/simulator.js'

// Screen of a foldable simulator. WDA only sees the outer screen, so it shows
// black while the iPhone Duo is open; then AXe streams the inner screen, in the
// panel's own orientation, and the encoder turns the frames upright. AXe's fast
// stream always shows the inner screen, so the closed Duo keeps WDA MJPEG.
// Both are switched after every pose change or rotation.
export default class IosAxeH264Capture extends IosH264Capture {
    constructor(options = {}, deps = {}) {
        super({...options}, deps)
        this.findAxe = deps.findAxe || findAxe
        this.spawnStream = deps.spawnStream || spawn
        this.axe = null
        this.streamProcess = null
        this.useWda = false
        this.onScreen = udid => {
            if (udid === this.options.serial) {
                this.restartForScreen().catch(error => this.fail(error))
            }
        }
    }

    async start() {
        const binary = await this.findAxe()
        if (!binary) {
            throw new Error('AXe is not installed (brew install cameroncooke/axe/axe)')
        }
        this.axe = new AxeClient(binary, this.options.serial)
        this.applyScreen(await this.axe.activeScreen())
        const info = await super.start()
        simulatorEvents.on('screen', this.onScreen)
        return info
    }

    applyScreen(screen) {
        this.useWda = screen.role !== 'inner'
        this.options.rotation = this.useWda ? 0 : screen.rotation
    }

    async restartForScreen() {
        if (this.stopped) {
            return
        }
        const screen = await this.axe.activeScreen()
        if (this.stopped) {
            return
        }
        this.closeMjpegStream()
        const previous = this.process
        this.applyScreen(screen)
        this.info = null
        this.codecConfig = null
        this.output = Buffer.alloc(0)
        this.encoderFrameInFlight = false
        this.encoderFrameStartedAt = 0
        this.pendingJpegFrame = null
        this.spawnEncoder()
        previous?.stdin.end()
        previous?.kill()
        this.lastSourceFrameAt = Date.now()
        this.openMjpegStream()
    }

    openMjpegStream() {
        if (this.useWda) {
            super.openMjpegStream()
            return
        }
        if (this.stopped || this.paused || this.streamProcess) {
            return
        }
        const generation = ++this.streamGeneration
        const fps = Math.min(30, Math.max(1, Number(this.options.frameRate) || 15))
        const child = this.spawnStream(this.axe.binary, this.axe.streamArgs({fps, scale: 0.5, quality: 70}),
            {stdio: ['ignore', 'pipe', 'pipe']})
        this.streamProcess = child
        const current = () => generation === this.streamGeneration
        const push = rawFrameParser(frame => current() && this.onJpegFrame(frame))
        child.stdout.on('data', chunk => {
            try {
                push(chunk)
            }
            catch (error) {
                if (current()) {
                    this.recoverMjpegStream(error.message)
                }
            }
        })
        child.stderr.on('data', () => {})
        child.on('error', error => current() && this.recoverMjpegStream(error.message))
        child.on('exit', (code, signal) => {
            if (current()) {
                this.recoverMjpegStream(`AXe stream exited (${code ?? signal})`)
            }
        })
    }

    closeMjpegStream() {
        super.closeMjpegStream()
        this.streamProcess?.kill()
        this.streamProcess = null
    }

    recoverMjpegStream(reason) {
        if (this.useWda) {
            return super.recoverMjpegStream(reason)
        }
        if (this.stopped || this.paused || this.recovering) {
            return this.recoveryPromise
        }
        this.recovering = true
        this.closeMjpegStream()
        this.emit('warning', new Error(`Restarting the AXe screen stream: ${reason}`))
        this.recoveryPromise = new Promise(resolve => setTimeout(resolve, 1000))
            .then(() => {
                this.lastSourceFrameAt = Date.now()
                this.openMjpegStream()
            })
            .finally(() => {
                this.recovering = false
                this.recoveryPromise = null
            })
        return this.recoveryPromise
    }

    stop() {
        simulatorEvents.off('screen', this.onScreen)
        super.stop()
    }
}
