import net from 'node:net'
import {createInterface} from 'node:readline'
import {CONTROL_REFUSED, Ecp} from '../support/ecp.js'
import {canRestart, RokuDeveloper} from '../support/roku-developer.js'
import {TV_ERRORS, TvError} from '../support/tv-error.js'

// Mercury's key names and the buttons of a Roku remote.
const KEYS = {
    home: 'Home',
    back: 'Back',
    escape: 'Back',
    menu: 'Info',
    dpad_up: 'Up',
    dpad_down: 'Down',
    dpad_left: 'Left',
    dpad_right: 'Right',
    dpad_center: 'Select',
    del: 'Backspace',
    search: 'Search',
    volume_up: 'VolumeUp',
    volume_down: 'VolumeDown',
    mute: 'VolumeMute',
    power: 'Power',
    media_play_pause: 'Play',
    media_rewind: 'Rev',
    media_fast_forward: 'Fwd',
    media_previous: 'InstantReplay',
    page_up: 'ChannelUp',
    page_down: 'ChannelDown'
}

const SIZES = {'720p': [1280, 720], '480p': [720, 480]}
const DEV_APP = 'dev'
// "dev?contentId=1234&mediaType=movie": an app, and what it should open.
const DEEP_LINK = /^[\w.-]+(\?[^\s#]*)?$/
// Taking a picture keeps the Roku busy, and the app under test runs on the same processor.
const PICTURE_INTERVAL_MS = 1000
// A refused password stays wrong until somebody changes it, so there is no hurry to offer it again.
const REFUSED_PASSWORD_MS = 30_000
const ASLEEP = ['Ready', 'DisplayOff', 'PowerOff', 'Suspend']

const PICTURE_PROBLEMS = {
    [TV_ERRORS.SETUP_REQUIRED]: 'setup',
    [TV_ERRORS.SETUP_REFUSED]: 'password',
    [TV_ERRORS.DEVELOPER_MODE_OFF]: 'developer'
}

/** @param {Record<string, string>} info */
const readIdentity = info => {
    const [width, height] = SIZES[info['ui-resolution']] || [1920, 1080]
    const wired = info['network-type'] === 'ethernet'
    return {
        serial: info['serial-number'],
        platform: 'Roku',
        manufacturer: info['vendor-name'] || 'Roku',
        model: info['model-number'] || info['model-name'] || 'Roku',
        marketName: info['friendly-model-name'] || info['model-name'] || 'Roku',
        product: info['user-device-name'] || info['friendly-device-name'] || '',
        version: info['software-version'] || '',
        macAddress: (wired ? info['ethernet-mac'] : info['wifi-mac']) || info['ethernet-mac'] || '',
        width,
        height
    }
}

/** A Roku player, stick or TV. There is no lasting connection: every command is a request of its own. */
export class RokuTv {

    /** @type {import('../support/messages.js').TvIdentity | undefined} */
    identity

    /** Called when the TV ends the connection, which a Roku does not have. @type {(() => void) | undefined} */
    onLost

    pictureIntervalMs = PICTURE_INTERVAL_MS
    // The answer to a key press says when the Roku has it, so presses need no pause between them.
    keyPauseMs = 0

    /** Something its owner has to change before the device can be used fully. */
    notice = ''

    /** When a refused developer password may be offered for a picture again. */
    #passwordAt = 0

    /** Whether it was in standby when it had no picture to give. */
    #asleep = false

    /**
     * @param {{
     *   host: string, secret?: string,
     *   ports?: {control?: number, developer?: number, log?: number}
     * }} options `secret` is the developer password
     */
    constructor({host, secret, ports = {}}) {
        this.host = host
        this.controlPorts = [ports.control || 8060]
        this.logPort = ports.log || 8085
        this.ecp = new Ecp({host, port: ports.control})
        this.developer = new RokuDeveloper({host, password: secret, port: ports.developer})
    }

    /** Finds out which device answers at the address. */
    async open() {
        const info = await this.ecp.deviceInfo()
        if (!info['serial-number']) {
            throw new Error(`${this.host} does not answer like a Roku`)
        }
        this.identity = readIdentity(info)
        this.notice = info['ecp-setting-mode'] === 'limited' ? CONTROL_REFUSED : ''
        return info
    }

    /** A Roku asks nobody, and tells when it takes no commands with every answer. */
    async pair() {}

    async connect() {}

    close() {}

    /** Somebody starts to use the device. */
    async begin() {
        this.#passwordAt = 0
        const {serial} = /** @type {{serial: string}} */ (this.identity)
        const info = await this.open()
        if (this.identity?.serial !== serial) {
            throw new Error(`Another Roku answers at ${this.host} now`)
        }
        if (ASLEEP.includes(info['power-mode'])) {
            await this.ecp.press('PowerOn')
        }
    }

    end() {
        return this.ecp.press('Home')
    }

    /**
     * @param {string} key
     * @param {{typed?: boolean}} [context] whether text was typed right before
     * @returns {Promise<any> | false} false when a Roku has no such button
     */
    key(key, {typed = false} = {}) {
        // On the keyboard screen Select types the letter that has the focus; Enter confirms the text.
        const confirm = typed ? 'Enter' : 'Select'
        const button = key === 'enter' ? confirm : Object.hasOwn(KEYS, key) && KEYS[key]
        if (button && this.#asleep) {
            // In standby it ignores most of its buttons.
            this.#asleep = false
            return this.ecp.press('PowerOn')
        }
        return button && this.ecp.press(button)
    }

    /** @param {string} text */
    async text(text) {
        for (const character of text) {
            await (character === '\n' ? this.ecp.press('Enter') : this.ecp.type(character))
        }
    }

    /** @returns {Promise<{image?: Buffer, missing?: string, app?: string}>} */
    async picture() {
        const picture = await this.#takePicture()
        this.#asleep = !picture.image && ASLEEP.includes((await this.ecp.deviceInfo())['power-mode'])
        return this.#asleep ? {missing: 'standby'} : picture
    }

    /** @returns {Promise<{image?: Buffer, missing?: string, app?: string}>} */
    async #takePicture() {
        const app = await this.ecp.activeApp()
        if (this.developer.enabled && app.id !== DEV_APP) {
            return {missing: 'app', app: app.name}
        }
        if (performance.now() < this.#passwordAt) {
            return {missing: PICTURE_PROBLEMS[TV_ERRORS.SETUP_REFUSED], app: app.name}
        }
        try {
            return {image: await this.developer.picture()}
        }
        catch (/** @type {any} */ error) {
            const missing = PICTURE_PROBLEMS[error.code]
            if (error.code === TV_ERRORS.SETUP_REFUSED) {
                this.#passwordAt = performance.now() + REFUSED_PASSWORD_MS
            }
            if (missing) {
                return {missing, app: app.name}
            }
            throw error
        }
    }

    apps() {
        return this.ecp.apps()
    }

    /** @param {string} id */
    launch(id) {
        return this.ecp.launch(id)
    }

    /** Leaving an app ends it. */
    closeApp() {
        return this.ecp.press('Home')
    }

    /** @param {string} link */
    async openLink(link) {
        if (!DEEP_LINK.test(link)) {
            throw new Error('A Roku has no web browser; give an app and its content, like dev?contentId=1234&mediaType=movie')
        }
        await this.ecp.request(`launch/${link}`, 'POST')
    }

    /**
     * @param {string} path
     * @param {{launch?: boolean, onStage?: (stage: string) => void}} [options]
     * @returns {Promise<{id: string, launchError?: Error}>}
     */
    async install(path, {launch = true, onStage} = {}) {
        onStage?.('installing_app')
        const {identical} = await this.developer.install(path, {launch})
        this.#passwordAt = 0
        if (launch && identical) {
            onStage?.('launching_app')
            return this.launch(DEV_APP).then(() => ({id: DEV_APP}), error => ({id: DEV_APP, launchError: error}))
        }
        return {id: DEV_APP}
    }

    /** @param {string} id */
    async uninstall(id) {
        if (id !== DEV_APP) {
            throw new TvError(TV_ERRORS.INVALID_PACKAGE, 'Mercury can remove only the app that was installed from here')
        }
        await this.developer.uninstall()
    }

    async reboot() {
        const {version} = /** @type {{version: string}} */ (this.identity)
        if (!canRestart(version)) {
            throw new Error(`Restarting needs Roku OS 15.0.4 or later; this one has ${version}`)
        }
        await this.developer.reboot()
    }

    /**
     * The output of the installed app. A Roku shows it to one reader at a time.
     *
     * @param {(line: string) => void} onLine
     * @param {(error?: Error) => void} onEnd
     * @returns {() => void} stop
     */
    openLog(onLine, onEnd) {
        const socket = net.connect({host: this.host, port: this.logPort})
        let problem
        createInterface({input: socket}).on('line', onLine).on('error', () => {})
        socket.on('error', error => {
            problem = error
        })
        socket.on('close', () => onEnd(problem))
        return () => {
            socket.removeAllListeners('close')
            socket.destroy()
        }
    }
}
