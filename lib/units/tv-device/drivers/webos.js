import {setTimeout as delay} from 'node:timers/promises'
import {fetchFrom} from '../support/http.js'
import {readIpk} from '../support/ipk.js'
import {SsapClient} from '../support/ssap.js'
import {TV_ERRORS} from '../support/tv-error.js'
import {WebosDeveloper} from '../support/webos-developer.js'

// Mercury's key names and the buttons of an LG remote. Power is missing on purpose: the TV leaves
// the network when it turns off, and nobody could turn it on again from here.
const KEYS = {
    home: 'HOME',
    back: 'BACK',
    escape: 'BACK',
    menu: 'MENU',
    dpad_up: 'UP',
    dpad_down: 'DOWN',
    dpad_left: 'LEFT',
    dpad_right: 'RIGHT',
    dpad_center: 'ENTER',
    enter: 'ENTER',
    app_switch: 'RECENT',
    volume_up: 'VOLUMEUP',
    volume_down: 'VOLUMEDOWN',
    mute: 'MUTE',
    media_stop: 'STOP',
    media_rewind: 'REWIND',
    media_fast_forward: 'FASTFORWARD',
    page_up: 'CHANNELUP',
    page_down: 'CHANNELDOWN'
}

const TV_APPS = {settings: 'com.palm.app.settings', store: 'com.webos.app.discovery'}
// Behind these is nothing to go back to, so they are not closed.
const BASE_APP = /^com\.webos\.app\.(home|livetv|hdmi\d*|externalinput\..+)$/
const ASLEEP = /^(power off|suspend|active standby)$/i
// Buttons that come faster than this get lost on the way.
const KEY_PAUSE_MS = 60
const PICTURE_INTERVAL_MS = 400
// A fresh app takes a moment until the TV can start it.
const LAUNCH_ATTEMPTS = 4

/** An LG TV with webOS. It is one connection that stays open, and closes when the TV turns off. */
export class WebosTv {
    keyPauseMs = KEY_PAUSE_MS
    pictureIntervalMs = PICTURE_INTERVAL_MS
    notice = ''

    /** @type {(() => void) | undefined} called when the TV ends the connection */
    onLost

    /** @type {import('../support/messages.js').TvIdentity | undefined} */
    identity

    // What the TV said last; null until it did, and on software that does not tell.

    /** @type {string | null} */
    app = null

    /** @type {string | null} */
    power = null

    /** @type {boolean | null} whether a text field is open */
    typing = null
    playing = false

    /**
     * @param {{
     *   host: string, secret?: string,
     *   store: import('../support/tv-store.js').TvStore,
     *   ports?: {secure?: number, plain?: number, ssh?: number, key?: number},
     *   promptTimeoutMs?: number
     * }} options `secret` is the passphrase of its Developer Mode
     */
    constructor({host, secret, store, ports = {}, promptTimeoutMs}) {
        this.host = host
        this.store = store
        this.ports = ports
        this.controlPorts = [ports.secure || 3001, ports.plain || 3000]
        this.promptTimeoutMs = promptTimeoutMs
        this.developer = new WebosDeveloper({host, passphrase: secret, store, ports})

        /** @type {SsapClient | null} */
        this.client = null
    }

    /** Connects and finds out which TV answers at the address. The TV shows nothing of it. */
    async open() {
        this.close()
        const client = new SsapClient({host: this.host, ports: this.ports, promptTimeoutMs: this.promptTimeoutMs})
        this.client = client
        try {
            await client.open()
            const serial = client.hello.deviceUUID || client.system.serialNumber
            if (!serial) {
                throw new Error(`The TV at ${this.host} does not say which one it is`)
            }
            this.identity = {
                serial: String(serial),
                platform: 'webOS',
                manufacturer: 'LG',
                model: client.system.modelName || 'LG TV',
                marketName: client.system.modelName || 'LG TV',
                product: '',
                version: client.hello.deviceOSReleaseVersion || '',
                macAddress: '',
                width: 1920,
                height: 1080
            }
            this.developer.serial = this.identity.serial
        }
        catch (error) {
            this.close()
            throw error
        }
        client.on('close', () => {
            if (this.client === client) {
                this.client = null
                this.onLost?.()
            }
        })
    }

    #request(uri, payload, onUpdate) {
        if (!this.client) {
            return Promise.reject(new Error('The TV is not connected'))
        }
        return this.client.request(uri, payload, onUpdate)
    }

    #savedPairing() {
        const saved = this.store.read(this.developer.serial, 'json')
        try {
            return saved && JSON.parse(saved)
        }
        catch {
            return null
        }
    }

    /**
     * Makes sure that the TV takes commands from Mercury.
     *
     * @param {{onPrompt?: () => void}} [options] called when the TV asks the person in front of it;
     *   without it this fails instead of asking
     */
    async pair({onPrompt} = {}) {
        const client = this.client
        if (!client) {
            throw new Error('The TV is not connected')
        }
        const saved = this.#savedPairing()
        if (onPrompt) {
            await this.store.prepare()
        }
        const pairing = await client.register({pairing: saved, onPrompt})
        if (pairing.key !== saved?.key || pairing.certificate !== saved?.certificate) {
            await this.store.write(this.developer.serial, 'json', JSON.stringify(pairing))
        }

        // The address of the network the TV uses, for the page with its details.
        const network = await this.#request('com.webos.service.connectionmanager/getinfo').catch(() => null)
        if (this.identity) {
            this.identity.macAddress = network?.wiredInfo?.macAddress || network?.wifiInfo?.macAddress || ''
        }
    }

    /** Signs in and follows what happens on the TV. */
    async connect() {
        await this.pair()
        this.app = this.power = this.typing = null
        const follow = (uri, onUpdate) => this.#request(uri, {}, onUpdate).catch(error => {
            // Which of these a TV has depends on its webOS version.
            if (error.code !== TV_ERRORS.COMMAND_REFUSED) {
                throw error
            }
        })
        await Promise.all([
            follow('com.webos.applicationManager/getForegroundAppInfo', ({appId}) => {
                this.app = appId
            }),
            follow('com.webos.service.tvpower/power/getPowerState', ({state}) => {
                this.power = state
            }),
            follow('com.webos.service.ime/registerRemoteKeyboard', ({currentWidget}) => {
                if (currentWidget) {
                    this.typing = Boolean(currentWidget.focus)
                }
            })
        ])
    }

    close() {
        const client = this.client
        this.client = null
        client?.close()
    }

    get asleep() {
        return ASLEEP.test(this.power || '')
    }

    /** Somebody starts to use the TV. */
    async begin() {
        if (this.asleep) {
            await this.#request('system/turnOn')
        }
        else if (/^screen off$/i.test(this.power || '')) {
            await this.#request('com.webos.service.tvpower/power/turnOnScreen', {standbyMode: 'active'})
        }
    }

    end() {
        return this.closeApp()
    }

    /**
     * @param {string} key
     * @returns {Promise<any> | false} false when an LG remote has no such button
     */
    key(key) {
        if (key === 'enter' && this.typing) {
            return this.#request('com.webos.service.ime/sendEnterKey')
        }
        if (key === 'del') {
            return this.typing === false ?
                Promise.resolve() :
                this.#request('com.webos.service.ime/deleteCharacters', {count: 1})
        }
        if (key === 'media_play_pause') {
            return this.#playOrPause()
        }
        if (Object.hasOwn(TV_APPS, key)) {
            return this.launch(TV_APPS[key])
        }
        return Object.hasOwn(KEYS, key) && this.#button(KEYS[key])
    }

    async #button(name) {
        if (!this.client) {
            throw new Error('The TV is not connected')
        }
        if (this.asleep) {
            // It would ignore the button, and there is no other way to switch it on from here.
            await this.begin()
            return
        }
        await this.client.button(name)
    }

    // The remote has one button for each, but Mercury's bar has a single one.
    async #playOrPause() {
        const media = await this.#request('com.webos.media/getForegroundAppInfo').catch(() => null)
        const playing = Array.isArray(media?.foregroundAppInfo) ?
            media.foregroundAppInfo.some(({playState}) => playState === 'playing') :
            this.playing
        this.playing = !playing
        await this.#button(playing ? 'PAUSE' : 'PLAY')
    }

    /** @param {string} text */
    async text(text) {
        if (this.typing === false) {
            throw new Error('No text field is open on the TV; select one and press OK first')
        }
        await this.#request('com.webos.service.ime/insertText', {text, replace: 0})
    }

    /** @returns {Promise<{image?: Buffer, missing?: string, app?: string}>} */
    async picture() {
        if (this.asleep) {
            return {missing: 'standby'}
        }
        let imageUri
        try {
            ({imageUri} = await this.#request('tv/executeOneShot'))
        }
        catch (/** @type {any} */ error) {
            if (error.code === TV_ERRORS.COMMAND_REFUSED) {
                return {missing: 'unsupported'}
            }
            throw error
        }
        const address = new URL(imageUri)
        address.hostname = this.host
        const {status, body} = await fetchFrom(address)
        if (status !== 200 || body.length === 0) {
            throw new Error(`The TV answered with HTTP ${status} instead of a picture`)
        }
        return {image: body}
    }

    async apps() {
        const {launchPoints = []} = await this.#request('com.webos.applicationManager/listLaunchPoints')
        return launchPoints.map(({id, title}) => ({id, name: title || id, version: ''}))
    }

    /** @param {string} id */
    async launch(id) {
        await this.#request('system.launcher/launch', {id})
    }

    async closeApp() {
        const id = this.app
        if (id && !BASE_APP.test(id)) {
            await this.#request('system.launcher/close', {id})
        }
    }

    /** @param {string} link */
    async openLink(link) {
        if (!/^https?:$/.test(URL.parse(link)?.protocol || '')) {
            throw new Error('The browser of the TV opens only http and https addresses')
        }
        await this.#request('system.launcher/open', {target: link})
    }

    /**
     * @param {string} path
     * @param {{launch?: boolean, onStage?: (stage: string) => void}} [options]
     * @returns {Promise<{id: string, launchError?: Error}>}
     */
    async install(path, {launch = true, onStage} = {}) {
        const {id} = await readIpk(path)
        onStage?.('pushing_app')
        await this.developer.install(path, {onSent: () => onStage?.('installing_app')})
        if (launch) {
            onStage?.('launching_app')
            for (let attempt = 1; ; attempt++) {
                try {
                    await this.launch(id)
                    break
                }
                catch (/** @type {any} */ error) {
                    if (attempt === LAUNCH_ATTEMPTS) {
                        return {id, launchError: error}
                    }
                    await delay(1000)
                }
            }
        }
        return {id}
    }

    /** @param {string} id */
    uninstall(id) {
        return this.developer.uninstall(id)
    }
}
