import {spawn} from 'node:child_process'
import {EventEmitter} from 'node:events'
import {mkdtempSync, rmSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import grpc from '@grpc/grpc-js'
import loader from '@grpc/proto-loader'
import {partitionAnnexBParameterSets} from '../screen/h264-capture.js'
import {isLandscapeVideo} from '../util/h264-size.js'

// The protocol is pinned alongside the companion in scripts/install-ios-native.sh.
const definition = loader.loadSync(fileURLToPath(new URL('./idb.proto', import.meta.url)), {longs: Number})
const service = /** @type {grpc.GrpcObject} */ (grpc.loadPackageDefinition(definition).idb)
const CompanionService = /** @type {grpc.ServiceClientConstructor} */ (service.CompanionService)

// idb's numbers for a phone held upright and turned to the left by one, two and three quarters.
// They count from zero when idb is to turn it.
const HELD = [1, 3, 2, 4]

// Asks for the lock and changes nothing.
const LOCK_STATE = 0

// While a phone folds, idb itself waits five seconds for the end of that before it answers.
const DESCRIBE_TIMEOUT = 8000

// How long the hinge takes from one end to the other, and iOS to follow it.
const HINGE_TIME = 2000

// idb ends a video within a moment. A call that is open for longer is given up.
const VIDEO_END_TIMEOUT = 5000

export const nativeTool = name => join(process.env.MERCURY_HOME || join(homedir(), '.mercury-farm'), 'native', name)

export class Idb {
    constructor(serial, {deviceSet = '', foldable = false} = {}) {
        this.serial = serial
        this.deviceSet = deviceSet
        this.foldable = foldable

        /** @type {boolean | null} how the last video of the screen lay */
        this.landscape = null

        // The rotation of the screen while the phone stands upright.
        this.uprightRotation = 0

        // Whether iOS has named the screen in use since this began.
        this.hasSettled = false
    }

    async connect() {
        if (this.ready) {
            return this.ready
        }
        // Keep the socket below Darwin's sun_path length limit, in a private directory.
        const dir = this.dir = mkdtempSync('/tmp/mercury-idb-')
        const socket = join(dir, 'idb.sock')
        const args = ['--udid', this.serial, '--only', 'simulator', '--grpc-domain-sock', socket]
        if (this.deviceSet) {
            args.push('--device-set-path', this.deviceSet)
        }
        const child = spawn(process.env.IOS_IDB_COMPANION || nativeTool('idb_companion'), args, {
            stdio: ['ignore', 'ignore', 'ignore']
        })
        this.child = child
        const client = new CompanionService('unix:' + socket, grpc.credentials.createInsecure(), {
            'grpc.max_receive_message_length': 32 * 1024 * 1024,
            'grpc.initial_reconnect_backoff_ms': 100
        })
        this.client = client
        this.ready = new Promise((resolve, reject) => {
            child.once('error', error => {
                const missing = /** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT'
                reject(missing ? new Error('idb_companion is not installed; simulators need it. Run: bash ~/.mercury-farm/current/scripts/install-ios-native.sh idb') : error)
            })
            child.once('close', code => {
                if (child === this.child) {
                    this.close()
                }
                reject(new Error('idb_companion exited: ' + code))
            })
            client.waitForReady(Date.now() + 15000, error => error ? reject(error) : resolve(client))
        }).catch(error => {
            if (child === this.child) {
                this.close()
            }
            throw error
        })
        return this.ready
    }

    async request(method, input = {}, timeout = 5000) {
        const client = await this.connect()
        return new Promise((resolve, reject) => {
            client[method](input, {deadline: Date.now() + timeout}, (error, value) => error ? reject(error) : resolve(value))
        })
    }

    /** What idb knows about the simulator, and which of its screens is in use if it names them. */
    async describe() {
        const {targetDescription: target} = await this.request('describe', {}, DESCRIBE_TIMEOUT)
        if (target.udid.toLowerCase() !== this.serial.toLowerCase()) {
            throw new Error('idb target mismatch')
        }
        const active = target.displays?.find(d => d.active && d.integrated)
        this.hasSettled ||= Boolean(active)
        return {target, active}
    }

    /**
     * An iPhone Duo mostly comes up with both of its screens lit. idb takes that for a fold that never ends,
     * and as long as it does there is neither a picture nor a touch. Moving the hinge a little puts one of them
     * out, but iOS then often misses the next time the phone is opened. It has to go all the way once.
     */
    settle() {
        this.settling ??= (async() => {
            const {angle = 0} = await this.request('hingeAngle')
            await this.request('setHingeAngle', {angle: angle < 90 ? 180 : 0})
            await delay(HINGE_TIME)
            // idb can wait for the hinge only at its two ends.
            await this.request('setHingeAngle', {angle, confirm: angle === 0 || angle === 180}, 30000)
            return this.describe()
        })().finally(() => {
            this.settling = null
        })
        return this.settling
    }

    async display() {
        const now = await this.describe()
        const {target, active} = this.foldable && !now.active && !this.hasSettled ? await this.settle() : now
        const screen = active || target.screenDimensions
        if (!screen?.width || !screen.height || !screen.density) {
            throw new Error('No active idb display')
        }
        let {width, height} = screen
        const {density: scale} = screen
        // A runtime before iOS 27 names no displays, and the size of its screen is the upright one.
        // Only the video shows that an app has turned it.
        if (!active && this.landscape !== null && this.landscape !== width > height) {
            [width, height] = [height, width]
        }
        // The inner screen of an iPhone Duo lies on its side while the phone stands upright, and follows every turn.
        const outer = target.screenDimensions
        const isInner = Boolean(active && outer) && Math.max(width, height) !== Math.max(outer.width, outer.height)
        this.uprightRotation = isInner ? 90 : 0
        const isLandscape = width > height
        const {orientation} = isInner || isLandscape ? await this.request('getOrientation') : {orientation: HELD[0]}
        let rotation = (Math.max(HELD.indexOf(orientation), 0) * 90 + this.uprightRotation) % 360
        // An app can lie on its side in an upright phone, and nothing tells how a phone lying flat is turned.
        if ((rotation % 180 === 90) !== isLandscape) {
            rotation = isLandscape ? 90 : 0
        }
        return {width, height, scale, rotation, asleep: await this.isLocked()}
    }

    // The screen of a locked simulator is dark.
    async isLocked() {
        const {locked = false} = await this.request('lockScreen', {action: LOCK_STATE}).catch(() => ({}))
        return locked
    }

    /** Turns the phone until its screen has the given rotation. */
    async rotate(rotation) {
        const quarters = (rotation - this.uprightRotation + 360) % 360 / 90
        await this.request('setOrientation', {orientation: HELD[quarters] - 1, confirm: true})
    }

    async screenshot() {
        return (await this.request('screenshot')).imageData
    }

    async touch(phase, point) {
        if (phase === 'down') {
            const client = await this.connect()
            this.contact = this.openHid(client)
        }
        const contact = this.contact
        if (!contact) {
            return
        }
        // idb's first DOWN starts a contact, later DOWNs are position samples.
        contact.stream.write({press: {direction: phase === 'up' ? 1 : 0, action: {touch: {point}}}})
        if (phase === 'up') {
            this.contact = null
            contact.stream.end()
            await contact.done
        }
    }

    openHid(client) {
        let finish
        const done = new Promise((resolve, reject) => {
            finish = error => error ? reject(error) : resolve(undefined)
        })
        const stream = client.hid({deadline: Date.now() + 120000}, finish)
        stream.on('error', finish)
        // The stream of a finger may fail before the next move or the pointer-up waits for it.
        done.catch(error => {
            if (this.contact?.stream === stream) {
                this.contact = null
                console.warn('idb HID stream failed:', error.message)
            }
        })
        return {stream, done}
    }

    async hid(...events) {
        const {stream, done} = this.openHid(await this.connect())
        for (const event of events) {
            stream.write(event)
        }
        stream.end()
        await done
    }

    async close() {
        this.contact?.stream.cancel()
        this.contact = null
        this.client?.close()
        this.client = this.ready = null

        // The companion can outlive this process, and then nobody would be left to remove it.
        if (this.dir) {
            rmSync(this.dir, {recursive: true, force: true})
            this.dir = null
        }
        const child = this.child
        this.child = null
        if (child && child.exitCode === null && !child.signalCode) {
            child.kill()
            const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
            timer.unref()
            child.once('close', () => clearTimeout(timer))
        }
    }
}

export class IdbCapture extends EventEmitter {
    constructor(options) {
        super()
        this.options = options
        this.source = 'idb'
    }

    async start() {
        const {idb, nativeFrameRate, nativeBitrate, serial} = this.options
        const client = await idb.connect()
        const dimensions = await idb.display()
        if (this.stopped) {
            throw new Error('idb capture cancelled')
        }
        const call = this.call = client.videoStream()
        return new Promise((resolve, reject) => {
            let started = false
            const timer = setTimeout(() => fail(new Error('idb did not send a keyframe')), 12000)
            const fail = error => {
                if (this.stopped) {
                    return
                }
                clearTimeout(timer)
                this.cancelStart = null
                this.stop()
                if (started) {
                    this.emit('error', error)
                }
                else {
                    reject(error)
                }
            }
            this.cancelStart = () => {
                clearTimeout(timer)
                reject(new Error('idb capture cancelled'))
            }
            const ended = error => {
                this.call = null
                fail(error)
            }
            call.on('error', ended)
            call.on('end', () => ended(new Error('idb video stream ended')))
            call.on('data', ({payload}) => {
                if (this.stopped || !payload?.data?.length) {
                    return
                }
                const {frame, config} = partitionAnnexBParameterSets(payload.data)
                const pts = Number(process.hrtime.bigint() / 1000n)
                // idb's AnnexBFrameWriter prepends SPS/PPS on every IDR.
                const keyframe = config.length > 0
                if (keyframe) {
                    const landscape = isLandscapeVideo(config)
                    if (landscape !== null && landscape !== idb.landscape) {
                        idb.landscape = landscape
                        this.options.screenTurned?.()
                    }
                    this.emit('packet', {config: true, keyframe: false, data: config, pts})
                }
                if (!started && keyframe) {
                    started = true
                    clearTimeout(timer)
                    this.cancelStart = null
                    resolve({name: serial, source: this.source, ...dimensions})
                }
                if (started && frame.length) {
                    this.emit('packet', {keyframe, data: frame, pts})
                }
            })
            call.write({start: {format: 0, fps: nativeFrameRate, avgBitrate: nativeBitrate, keyFrameRate: 1}})
        })
    }

    stop() {
        if (this.stopped) {
            return
        }
        this.stopped = true
        this.cancelStart?.()
        const {call} = this
        if (!call) {
            return
        }
        // idb takes a call that is only cancelled for a fault and goes on encoding, once more for every viewer
        // that left. That keeps the encoder of the Mac busy, which the phones with iOS 27 need for their screen.
        call.write({stop: {}})
        call.end()
        const timer = setTimeout(() => call.cancel(), VIDEO_END_TIMEOUT)
        timer.unref()
        call.once('status', () => clearTimeout(timer))
    }
}
