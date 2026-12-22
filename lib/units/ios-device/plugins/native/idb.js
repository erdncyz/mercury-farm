import {spawn} from 'node:child_process'
import {EventEmitter} from 'node:events'
import {mkdtempSync, rmSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import grpc from '@grpc/grpc-js'
import loader from '@grpc/proto-loader'
import {partitionAnnexBParameterSets} from '../screen/h264-capture.js'

// The protocol is pinned alongside the companion in scripts/install-ios-native.sh.
const definition = loader.loadSync(fileURLToPath(new URL('./idb.proto', import.meta.url)), {longs: Number})
const service = /** @type {grpc.GrpcObject} */ (grpc.loadPackageDefinition(definition).idb)
const CompanionService = /** @type {grpc.ServiceClientConstructor} */ (service.CompanionService)

export const nativeTool = name => join(process.env.MERCURY_HOME || join(homedir(), '.mercury-farm'), 'native', name)

export class Idb {
    constructor(serial, deviceSet) {
        this.serial = serial
        this.deviceSet = deviceSet
    }

    async connect() {
        if (this.ready) {
            return this.ready
        }
        // Keep the socket below Darwin's sun_path length limit, in a private directory.
        const dir = mkdtempSync('/tmp/mercury-idb-')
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
                rmSync(dir, {recursive: true, force: true})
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

    async display() {
        const {targetDescription: target} = await this.request('describe')
        if (target.udid.toLowerCase() !== this.serial.toLowerCase()) {
            throw new Error('idb target mismatch')
        }
        const screen = target.displays?.find(d => d.active && d.integrated) || target.screenDimensions
        if (!screen?.width || !screen.height || !screen.density) {
            throw new Error('No active idb display')
        }
        const {width, height, density: scale} = screen
        let rotation = 0
        if (width > height) {
            const state = await this.request('getOrientation')
            rotation = state.orientation === 4 ? 270 : 90
        }
        return {width, height, scale, rotation}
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
        // A stream may fail before the user's next input or pointer-up.
        done.catch(error => {
            if (this.contact?.stream === stream) {
                this.contact = null
            }
            console.warn('idb HID stream failed:', error.message)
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
            call.on('error', fail)
            call.on('end', () => fail(new Error('idb video stream ended')))
            call.on('data', ({payload}) => {
                if (this.stopped || !payload?.data?.length) {
                    return
                }
                const {frame, config} = partitionAnnexBParameterSets(payload.data)
                const pts = Number(process.hrtime.bigint() / 1000n)
                // idb's AnnexBFrameWriter prepends SPS/PPS on every IDR.
                const keyframe = config.length > 0
                if (keyframe) {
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
        this.call?.cancel()
    }
}
