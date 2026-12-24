// SSAP, the way a phone app talks to a webOS TV: JSON messages over a WebSocket, and a second
// WebSocket for the buttons of the remote.
import {EventEmitter} from 'node:events'
import WebSocket from 'ws'
import {TV_ERRORS, TvError} from './tv-error.js'

const OPEN_TIMEOUT_MS = 5000
const ANSWER_TIMEOUT_MS = 15_000
// The TV takes its question off the screen after two minutes.
const PROMPT_TIMEOUT_MS = 130_000
// An answer that comes sooner than the question runs out was given by somebody.
const PROMPT_ANSWERED_MS = 110_000
const HEARTBEAT_MS = 10_000

// The permissions LG's own SDK lets an app ask for, as far as a farm uses them. The person in
// front of the TV grants them; asking for another one later means asking that person again.
const PERMISSIONS = [
    'LAUNCH', 'LAUNCH_WEBAPP', 'CONTROL_AUDIO', 'CONTROL_INPUT_MEDIA_PLAYBACK', 'CONTROL_POWER', 'CONTROL_DISPLAY',
    'CONTROL_TV_SCREEN', 'CONTROL_INPUT_TEXT', 'CONTROL_MOUSE_AND_KEYBOARD', 'READ_INSTALLED_APPS',
    'READ_RUNNING_APPS', 'READ_NETWORK_STATE'
]

/**
 * @typedef {{id?: string | number, type?: string, error?: string, payload: Record<string, any>}} Message
 * @typedef {{key: string, certificate: string}} Pairing the key the TV gave to Mercury, and the
 *   certificate it showed then, which is empty when the connection was not encrypted
 */

/** @returns {Message} */
const parse = data => {
    const message = JSON.parse(data.toString())
    // Errors sometimes carry an empty text instead of an object.
    return {...message, payload: message.payload && typeof message.payload === 'object' ? message.payload : {}}
}

/** One connection to one TV. Emits `close` when the TV ends it. */
export class SsapClient extends EventEmitter {

    /** @type {WebSocket | null} */
    #socket = null

    /** @type {Promise<WebSocket> | null} */
    #buttons = null

    /** @type {Map<string | number, (message: Message) => void>} */
    #listeners = new Map()

    /** @type {((message: Message) => void) | null} */
    #greeting = null
    #requests = 0

    /**
     * @param {{
     *   host: string,
     *   ports?: {secure?: number, plain?: number},
     *   promptTimeoutMs?: number
     * }} options
     */
    constructor({host, ports = {}, promptTimeoutMs = PROMPT_TIMEOUT_MS}) {
        super()
        this.host = host
        this.addresses = [`wss://${host}:${ports.secure || 3001}`, `ws://${host}:${ports.plain || 3000}`]
        this.promptTimeoutMs = promptTimeoutMs

        /** The fingerprint of the certificate this connection uses. */
        this.certificate = ''

        /** What the TV tells about itself before it knows the caller. */
        this.hello = {}
        this.system = {}
    }

    /**
     * @param {string} address
     * @returns {Promise<{socket: WebSocket, certificate: string}>}
     */
    #connect(address) {
        return new Promise((resolve, reject) => {
            const socket = new WebSocket(address, {
                handshakeTimeout: OPEN_TIMEOUT_MS,
                perMessageDeflate: false,
                // The TV signs its certificate itself, so no authority can vouch for it. The one it
                // showed when it was paired does; see register().
                rejectUnauthorized: false
            })
            let certificate = ''
            socket.once('upgrade', ({socket: connection}) => {
                certificate = 'getPeerCertificate' in connection ?
                    /** @type {import('node:tls').TLSSocket} */ (connection).getPeerCertificate().fingerprint256 : ''
            })
            socket.once('open', () => resolve({socket, certificate}))
            socket.on('error', reject)
        })
    }

    /** Connects and learns which TV this is. The TV shows nothing yet. */
    async open() {
        // New software takes only the encrypted address, webOS 1 to 3 may have only the other one.
        const {socket, certificate} = await this.#connect(this.addresses[0])
            .catch(() => this.#connect(this.addresses[1]))
        this.#socket = socket
        this.certificate = certificate

        let alive = true
        socket.on('pong', () => {
            alive = true
        })
        const heartbeat = setInterval(() => {
            if (!alive) {
                socket.terminate()
                return
            }
            alive = false
            socket.ping()
        }, HEARTBEAT_MS)
        socket.on('message', data => {
            try {
                this.#receive(parse(data))
            }
            catch {
                // Not a message of this protocol.
            }
        })
        socket.on('close', () => {
            clearInterval(heartbeat)
            this.#end()
        })

        const hello = await this.#exchange({id: 'hello', type: 'hello', payload: {appId: 'mercury', appName: 'Mercury'}})
        if (hello.type !== 'hello') {
            throw new Error(`${this.host} does not answer like an LG TV`)
        }
        this.hello = hello.payload
        // New software expects this question before the registration.
        this.system = (await this.#exchange({
            id: 'system', type: 'request', uri: 'ssap://system/getSystemInfo', payload: {}
        })).payload
    }

    /** @param {Message} message */
    #receive(message) {
        if (this.#greeting) {
            this.#greeting(message)
        }
        else {
            this.#listeners.get(message.id ?? '')?.(message)
        }
    }

    #end() {
        const wasOpen = Boolean(this.#socket)
        this.#socket = null
        this.#buttons?.then(socket => socket.close(), () => {})
        this.#buttons = null
        const lost = {type: 'lost', payload: {}}
        this.#greeting?.(lost)
        this.#listeners.forEach(listener => listener(lost))
        this.#listeners.clear()
        if (wasOpen) {
            this.emit('close')
        }
    }

    /**
     * The next message of the TV. Until it knows the caller, it answers one question after the other.
     *
     * @param {number} timeoutMs
     * @returns {Promise<Message>}
     */
    #next(timeoutMs) {
        return new Promise((resolve, reject) => {
            const finish = settle => {
                clearTimeout(timer)
                this.#greeting = null
                settle()
            }
            const timer = setTimeout(() => finish(() => reject(
                new Error(`The TV did not answer within ${timeoutMs / 1000} seconds`)
            )), timeoutMs)
            this.#greeting = message => finish(() => message.type === 'lost' ?
                reject(new Error('The TV closed the connection')) :
                resolve(message))
        })
    }

    #send(message) {
        if (this.#socket?.readyState !== WebSocket.OPEN) {
            throw new TvError(TV_ERRORS.NOT_CONNECTED, 'The TV is not connected')
        }
        this.#socket.send(JSON.stringify(message))
    }

    async #exchange(message, timeoutMs = ANSWER_TIMEOUT_MS) {
        this.#send(message)
        return this.#next(timeoutMs)
    }

    /**
     * Signs in. A TV that does not know the key asks the person in front of it, for two minutes.
     *
     * @param {{pairing?: Pairing, onPrompt?: () => void}} [options] `onPrompt` is called once the
     *   question is on the TV; without it the TV is not asked
     * @returns {Promise<Pairing>} what to sign in with next time
     */
    async register({pairing, onPrompt} = {}) {
        let key = pairing?.key || ''
        if (key && pairing?.certificate && pairing.certificate !== this.certificate) {
            if (!this.certificate) {
                throw new Error('The TV offers no encrypted connection, although it did when it was paired')
            }
            // Whoever answers now is not the TV that gave out this key, so it does not get to see it.
            key = ''
        }
        const unknown = new TvError(TV_ERRORS.PAIRING_NEEDED, 'The TV has to accept Mercury first')
        if (!key && !onPrompt) {
            throw unknown
        }

        let answer = await this.#exchange({
            id: 'register_0',
            type: 'register',
            payload: {
                forcePairing: false,
                pairingType: 'PROMPT',
                ...key ? {'client-key': key} : {},
                manifest: {manifestVersion: 1, permissions: PERMISSIONS}
            }
        })
        let askedAt = 0
        if (answer.type === 'response' && answer.payload.pairingType === 'PROMPT') {
            if (!onPrompt) {
                throw unknown
            }
            askedAt = performance.now()
            const decision = this.#next(this.promptTimeoutMs)
            onPrompt()
            answer = await decision.catch(error => {
                throw /did not answer/.test(error.message) ? this.#expired() : error
            })
        }

        const newKey = answer.type === 'registered' && (answer.payload['client-key'] || key)
        if (newKey) {
            return {key: newKey, certificate: this.certificate}
        }
        const reason = answer.error || `it answered "${answer.type}"`
        if (!askedAt) {
            // A TV that is still starting refuses everybody for a while.
            throw new Error(`The TV did not let Mercury in: ${reason}`)
        }
        throw performance.now() - askedAt < PROMPT_ANSWERED_MS ?
            new TvError(TV_ERRORS.PAIRING_REFUSED, `Mercury was refused on the TV (${reason})`) :
            this.#expired()
    }

    #expired() {
        return new TvError(TV_ERRORS.PAIRING_EXPIRED, 'Nobody accepted Mercury on the TV')
    }

    /**
     * @param {string} uri like "system.launcher/launch"
     * @param {object} [payload]
     * @param {(payload: Record<string, any>) => void} [onUpdate] subscribes, and gets every answer
     * @returns {Promise<Record<string, any>>} the first answer
     */
    request(uri, payload = {}, onUpdate) {
        return new Promise((resolve, reject) => {
            const id = ++this.#requests
            const timer = setTimeout(() => {
                this.#listeners.delete(id)
                reject(new Error(`The TV did not answer "${uri}" within ${ANSWER_TIMEOUT_MS / 1000} seconds`))
            }, ANSWER_TIMEOUT_MS)
            this.#listeners.set(id, message => {
                clearTimeout(timer)
                this.#listeners.delete(id)
                if (message.type === 'lost') {
                    reject(new TvError(TV_ERRORS.NOT_CONNECTED, 'The TV closed the connection'))
                }
                else if (message.type === 'error' || message.payload.returnValue === false) {
                    reject(new TvError(TV_ERRORS.COMMAND_REFUSED,
                        `The TV refused "${uri}": ${message.payload.errorText || message.error || 'no reason given'}`))
                }
                else {
                    if (onUpdate) {
                        this.#listeners.set(id, update => update.type === 'response' && onUpdate(update.payload))
                        onUpdate(message.payload)
                    }
                    resolve(message.payload)
                }
            })
            try {
                this.#send({id, type: onUpdate ? 'subscribe' : 'request', uri: `ssap://${uri}`, payload})
            }
            catch (error) {
                clearTimeout(timer)
                this.#listeners.delete(id)
                reject(error)
            }
        })
    }

    async #openButtons() {
        const {socketPath} = await this.request('com.webos.service.networkinput/getPointerInputSocket')
        const address = new URL(socketPath)
        // Never talk to any other device, whatever the answer says.
        address.hostname = this.host
        const {socket, certificate} = await this.#connect(address.href)
        if (certificate && this.certificate && certificate !== this.certificate) {
            socket.terminate()
            throw new Error('Another device answers in the place of the TV')
        }
        socket.on('close', () => {
            this.#buttons = null
        })
        return socket
    }

    /**
     * Presses a button of the remote. The TV does not confirm it.
     *
     * @param {string} name
     */
    async button(name) {
        this.#buttons ??= this.#openButtons().catch(error => {
            this.#buttons = null
            throw error
        })
        const socket = await this.#buttons
        await new Promise((resolve, reject) => {
            socket.send(`type:button\nname:${name}\n\n`, error => error ? reject(error) : resolve(true))
        })
    }

    close() {
        const socket = this.#socket
        this.#socket = null
        this.#end()
        socket?.close()
        // A TV that has gone away never confirms the close.
        setTimeout(() => socket?.terminate(), 1000).unref()
    }
}
