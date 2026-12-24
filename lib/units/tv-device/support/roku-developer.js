// The developer page of a Roku (port 80): installs an app, takes its picture and restarts the device.
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {DigestClient} from './http.js'
import {TV_ERRORS, TvError} from './tv-error.js'

const INSTALL_TIMEOUT_MS = 150_000
const PICTURE_TIMEOUT_MS = 15_000
// The app itself or the state of the Roku is the problem, so a second try would end the same way.
const FINAL_FAILURE = /compilation failed|corrupt zip|look for updates|did not answer/i
// Older software has no restart on this page.
const RESTART_SINCE = [15, 0, 4]

/** The page builds its messages with JavaScript, in one of two ways depending on the software. */
export const readMessages = html => {

    /** @type {{type: string, text: string}[]} */
    const messages = []
    const add = (type, text) => {
        if (!messages.some(message => message.text === text)) {
            messages.push({type: type.toLowerCase(), text})
        }
    }
    const calls = /Shell\.create\('Roku\.Message'\)\.trigger\('[\w\s]+',\s+'(\w+)'\)\.trigger\('[\w\s]+',\s+'(.*?)'\)/gi
    for (const [, type, text] of html.matchAll(calls)) {
        add(type, text)
    }
    for (const [, literal] of html.matchAll(/JSON\.parse\('(.+)'\);/gi)) {
        for (const text of [literal, literal.replace(/\\(['\\])/g, '$1')]) {
            try {
                for (const message of JSON.parse(text).messages) {
                    if (message.text_type === 'text') {
                        add(message.type, message.text)
                    }
                }
                break
            }
            catch {
                // Not a list of messages, or still escaped for the JavaScript around it.
            }
        }
    }
    return messages
}

/** @param {string} version */
export const canRestart = version => {
    const parts = version.split('.').map(Number)
    const place = RESTART_SINCE.findIndex((part, index) => (parts[index] || 0) !== part)
    return place === -1 || (parts[place] || 0) > RESTART_SINCE[place]
}

export class RokuDeveloper {

    /** @param {{host: string, password?: string, port?: number}} options */
    constructor({host, password = '', port = 80}) {
        this.enabled = Boolean(password)
        this.client = new DigestClient({
            origin: `http://${host}:${port}`, loginPath: '/plugin_install', username: 'rokudev', password
        })
    }

    /**
     * @param {string} path
     * @param {import('./http.js').RequestOptions} [options]
     */
    async request(path, options) {
        if (!this.enabled) {
            throw new TvError(TV_ERRORS.SETUP_REQUIRED,
                'Mercury has no developer password for this Roku; add it to its address in MERCURY_ROKUS')
        }
        const answer = await this.client.request(path, options).catch(error => {
            if (error.code === 'ECONNREFUSED') {
                throw new TvError(TV_ERRORS.DEVELOPER_MODE_OFF, 'Developer mode is off on this Roku')
            }
            throw error
        })
        if (answer.status === 401) {
            throw new TvError(TV_ERRORS.SETUP_REFUSED, 'The Roku does not accept the developer password in MERCURY_ROKUS')
        }
        return answer
    }

    /**
     * Sends the form of one of the page's tabs.
     *
     * @param {string} path
     * @param {Record<string, string | {filename: string, content: Buffer}>} fields
     * @param {number} timeoutMs
     */
    async submit(path, fields, timeoutMs) {
        const boundary = `mercury-${randomUUID()}`
        const parts = Object.entries(fields).flatMap(([name, value]) => {
            const file = typeof value === 'object'
            return [
                Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"${
                    file ? `; filename="${value.filename}"\r\nContent-Type: application/octet-stream` : ''
                }\r\n\r\n`),
                file ? value.content : Buffer.from(value),
                Buffer.from('\r\n')
            ]
        })
        const answer = await this.request(path, {
            method: 'POST',
            headers: {'Content-Type': `multipart/form-data; boundary=${boundary}`},
            body: Buffer.concat([...parts, Buffer.from(`--${boundary}--\r\n`)]),
            timeoutMs
        })
        const html = answer.body.toString('utf8')
        if (answer.status === 577 || /["']\s*failed\s+to\s+check\s+for\s+software\s+update\s*["']/i.test(html)) {
            throw new Error('The Roku has to look for updates first: Settings > System > Software update > Check now')
        }
        const messages = readMessages(html)
        const errors = messages.filter(({type}) => type === 'error').map(({text}) => text)
        if (errors.length > 0) {
            throw new Error(errors.join(' '))
        }
        if (answer.status < 200 || answer.status >= 300) {
            throw new Error(`The Roku answered with HTTP ${answer.status}`)
        }
        return {html, messages}
    }

    /**
     * Installs an app next to the ones from the store. A Roku holds one such app; the new one takes its place.
     *
     * @param {string} path a .zip with the app's manifest at its top
     * @param {{launch?: boolean}} [options]
     * @returns {Promise<{identical: boolean}>} whether the Roku had exactly this app already; it
     *   leaves that one as it is and does not start it
     */
    async install(path, {launch = true} = {}) {
        const archive = {filename: 'app.zip', content: await readFile(path)}
        const send = mysubmit => this.submit('/plugin_install', {
            mysubmit, archive, ...launch ? {} : {dev_autolaunch: '0'}
        }, INSTALL_TIMEOUT_MS)
        const {messages} = await send('Replace').catch(error => {
            if (error instanceof TvError || FINAL_FAILURE.test(error.message)) {
                throw error
            }
            // Some Rokus have nothing to replace yet and say so with an error.
            return send('Install')
        })
        return {identical: messages.some(({text}) => /identical to previous version/i.test(text))}
    }

    uninstall() {
        return this.submit('/plugin_install', {mysubmit: 'Delete', archive: ''}, INSTALL_TIMEOUT_MS)
    }

    /** The picture of the installed app; the Roku takes none of anything else. */
    async picture() {
        const {html} = await this.submit('/plugin_inspect', {mysubmit: 'Screenshot', archive: ''}, PICTURE_TIMEOUT_MS)
        const [, path] = /["'](pkgs\/dev(?:\.jpg|\.png)\?.+?)['"]/i.exec(html) || []
        if (!path) {
            throw new Error('The Roku took no picture')
        }
        const {status, body} = await this.request(`/${path}`, {timeoutMs: PICTURE_TIMEOUT_MS})
        if (status !== 200 || body.length === 0) {
            throw new Error(`The Roku answered with HTTP ${status} instead of a picture`)
        }
        return body
    }

    reboot() {
        return this.submit('/plugin_swup', {mysubmit: 'Reboot', archive: ''}, PICTURE_TIMEOUT_MS)
    }
}
