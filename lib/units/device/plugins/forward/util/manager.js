import {randomUUID} from 'node:crypto'
import {EventEmitter} from 'node:events'
import {createInterface} from 'node:readline'
import {connect} from '../../../../../util/connection.js'
import logger from '../../../../../util/logger.js'
import * as pathutil from '../../../../../util/pathutil.cjs'
import * as streamutil from '../../../../../util/streamutil.js'
import BlockReader from './reader.js'
import connectionTo from './target.js'
import BlockWriter from './writer.js'

const PROGRAM = '/data/local/tmp/mercury-forward.jar'
const START_TIMEOUT = 20000
const isPort = port => port > 0 && port < 65536

/** Connects an app on the device with the service it wants to reach, until both sides have sent everything. */
const carry = (app, target) => {
    const fromApp = app.pipe(new BlockReader())
    const toApp = target.pipe(new BlockWriter())
    let sending = 2
    const onSent = () => {
        if (!--sending) {
            app.end()
        }
    }
    const onBreak = () => {
        app.destroy()
        if (sending && !target.destroyed) {
            target.resetAndDestroy()
        }
    }

    fromApp.once('end', onSent)
    toApp.once('end', onSent)
    for (const stream of [app, target, fromApp, toApp]) {
        stream.on('error', onBreak)
    }
    for (const stream of [app, target]) {
        // After its end, a side can close while the last data is still on its way to the other one.
        stream.on('close', () => stream.readableEnded || onBreak())
    }
    fromApp.pipe(target)
    toApp.pipe(app, {end: false})
}

/**
 * The ports that are open on a device for its apps, and where they lead. A small program on the device opens
 * them (vendor/MercuryForward). It is started for the first port and ends when the user leaves the device.
 */
export default class ForwardManager extends EventEmitter {
    #log = logger.createLogger('device:plugins:forward:manager')
    #device
    #forwards = new Map()
    #queue = Promise.resolve()

    /** @type {Promise<{name: string, output: any}> | null} */
    #program = null

    /** @param device the adb client of the device */
    constructor(device) {
        super()
        this.#device = device
    }

    /**
     * Opens a port on the device. It replaces an earlier one with the same id or the same port.
     *
     * @throws when the device does not open the port, with the reason it gives
     */
    add(id, {devicePort, targetHost, targetPort}) {
        return this.#inTurn(async() => {
            if (!isPort(devicePort) || !isPort(targetPort)) {
                throw new Error('port out of range')
            }

            for (const [otherId, other] of this.#forwards) {
                if (otherId === id || other.devicePort === devicePort) {
                    this.#close(otherId)
                }
            }

            const program = await (this.#program ??= this.#start())
            const control = await this.#connect(program, `listen ${devicePort}`)
            const reader = createInterface({input: control})
            const lines = reader[Symbol.asyncIterator]()
            control.once('close', () => reader.close())
            const {value: answer = 'error no answer'} = await lines.next()
            if (answer !== 'ok') {
                control.destroy()
                throw new Error(answer.replace(/^error /, ''))
            }

            const forward = {
                devicePort, targetHost, targetPort, program, control,
                target: await connectionTo({targetHost, targetPort}),
                apps: new Set()
            }
            this.#forwards.set(id, forward)
            this.emit('add', id)
            this.#serve(id, forward, lines).catch(err => {
                this.#log.warn('Port %s on the device: %s', devicePort, err.message)
            })
        })
    }

    remove(id) {
        return this.#inTurn(() => this.#close(id))
    }

    /** Closes every port and ends the program on the device. */
    removeAll() {
        return this.#inTurn(async() => {
            for (const id of [...this.#forwards.keys()]) {
                this.#close(id)
            }
            const program = await this.#program?.catch(() => null)
            this.#program = null
            program?.output.destroy()
        })
    }

    listAll() {
        return [...this.#forwards].map(([id, {devicePort, targetHost, targetPort}]) => ({
            id, devicePort, targetHost, targetPort
        }))
    }

    /** One change at a time: somebody can leave the device while a port is still being opened. */
    #inTurn(change) {
        const result = this.#queue.then(change)
        this.#queue = result.catch(() => {})
        return result
    }

    #close(id) {
        const forward = this.#forwards.get(id)
        if (!forward) {
            return
        }
        this.#forwards.delete(id)
        forward.control.destroy()
        for (const app of forward.apps) {
            app.destroy()
        }
        this.emit('remove', id)
    }

    /** Lasts as long as the port is open. */
    async #serve(id, forward, lines) {
        for await (const line of lines) {
            this.#open(forward, line.replace(/^open /, '')).catch(err => {
                this.#log.warn('Could not take a connection to port %s: %s', forward.devicePort, err.message)
            })
        }
        if (this.#forwards.get(id) === forward) {
            this.#log.warn('Port %s on the device was closed', forward.devicePort)
            this.#close(id)
        }
    }

    async #open(forward, number) {
        const app = await this.#connect(forward.program, `take ${number}`)
        if (forward.control.destroyed) {
            app.destroy()
            return
        }
        forward.apps.add(app)
        app.once('close', () => forward.apps.delete(app))
        const onError = err => {
            // A name can lead to several addresses. Their errors come together, without a text of their own.
            const reason = err.message || err.errors?.map(({message}) => message).join(', ')
            this.#log.info('%s:%s: %s', forward.targetHost, forward.targetPort, reason)
            app.destroy()
        }
        const target = await connect({...forward.target, allowHalfOpen: true}).catch(onError)
        if (!target || app.destroyed) {
            target?.destroy()
            return
        }
        target.once('error', onError)
        carry(app, target)
    }

    async #connect({name}, request) {
        const connection = await this.#device.openLocal(`localabstract:${name}`)
        connection.on('error', err => this.#log.debug('Connection to the device: %s', err.message))
        connection.write(request + '\n')
        return connection
    }

    #start() {
        const program = this.#run()
        const onEnd = () => {
            // The next port starts it again.
            if (this.#program === program) {
                this.#program = null
            }
        }
        program.then(({output}) => output.once('close', onEnd), onEnd)
        return program
    }

    async #run() {
        const name = `mercury-forward-${randomUUID()}`
        this.#log.info('Starting the program that opens ports on the device')
        const copy = await this.#device.push(pathutil.vendor('MercuryForward/mercury-forward.jar'), PROGRAM, 0o644)
        await copy.waitForEnd()
        const output = await this.#device.shell(`CLASSPATH=${PROGRAM} exec app_process / io.mercury.Forward ${name}`)
        output.on('error', err => this.#log.warn('The program that opens ports: %s', err.message))
        try {
            await streamutil.findLine(output, /^ready$/).timeout(START_TIMEOUT)
        }
        catch (err) {
            output.destroy()
            throw err
        }
        output.resume()
        return {name, output}
    }
}
