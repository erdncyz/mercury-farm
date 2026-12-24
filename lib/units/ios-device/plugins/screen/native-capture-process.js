import {fork} from 'node:child_process'
import EventEmitter from 'node:events'
import {resolveNodeExecPath} from '../../../../util/node-exec-path.js'

// VideoToolbox is loaded by a native addon. A fault in that addon cannot be
// caught in JS, so keep it outside the process that owns the device and WDA.
export default class NativeCaptureProcess extends EventEmitter {
    constructor(options, spawnWorker = fork) {
        super()
        this.options = options
        this.spawnWorker = spawnWorker
        this.child = null
        this.starting = null
    }

    async start() {
        const child = this.spawnWorker(new URL('./native-capture-worker.js', import.meta.url), [], {
            execPath: resolveNodeExecPath(),
            execArgv: [],
            serialization: 'advanced',
            stdio: ['ignore', 'inherit', 'inherit', 'ipc']
        })
        this.child = child
        const ready = new Promise((resolve, reject) => {
            this.starting = {resolve, reject}
        })
        const fail = error => {
            if (child !== this.child) {
                return
            }
            const starting = this.starting
            this.stop(error)
            if (!starting) {
                this.emit('error', error)
            }
        }
        child.on('error', fail)
        child.once('exit', (code, signal) => fail(new Error(`Native iOS screen process exited (${signal || code})`)))
        child.on('message', (/** @type {any} */ message) => {
            if (child !== this.child) {
                return
            }
            switch (message.type) {
            case 'packet':
                this.emit('packet', message.packet)
                break
            case 'warning':
                this.emit('warning', new Error(message.message))
                break
            case 'error':
                fail(Object.assign(new Error(message.message), {code: message.code}))
                break
            case 'ready':
                this.starting?.resolve(message.info)
                this.starting = null
                break
            }
        })
        // Include the tunnel repair window, which can itself take 45 seconds.
        const timer = setTimeout(() => fail(new Error('Native iOS screen startup timed out')), 65000)
        try {
            const {serial, tv, nativeFrameRate, nativeBitrate, nativeStartupTimeoutMs,
                nativeStallTimeoutMs, nativeStallProbeTimeoutMs} = this.options
            try {
                child.send({serial, tv, nativeFrameRate, nativeBitrate, nativeStartupTimeoutMs,
                    nativeStallTimeoutMs, nativeStallProbeTimeoutMs})
            }
            catch (error) {
                fail(error)
            }
            return await ready
        }
        finally {
            clearTimeout(timer)
        }
    }

    pause() {}
    resume() {}

    stop(error = new Error('Native iOS screen stopped during startup')) {
        const child = this.child
        this.child = null
        this.starting?.reject(error)
        this.starting = null
        if (child && child.exitCode === null && child.signalCode === null) {
            if (child.connected) {
                child.disconnect()
            }
            const timer = setTimeout(() => child.kill('SIGKILL'), 2000)
            timer.unref()
            child.once('exit', () => clearTimeout(timer))
        }
    }
}
