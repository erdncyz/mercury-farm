// Roku's External Control Protocol: plain HTTP on port 8060, the same one its phone app uses.
import {fetchFrom} from './http.js'
import {TV_ERRORS, TvError} from './tv-error.js'

const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: '\''}

const decode = text => text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, decimal, name) =>
    hex || decimal ? String.fromCodePoint(parseInt(hex || decimal, hex ? 16 : 10)) : ENTITIES[name] ?? all
)

/**
 * The elements of an ECP answer that hold text. ECP nests nothing deeper than one level.
 *
 * @param {string} xml
 * @returns {{name: string, attributes: Record<string, string>, text: string}[]}
 */
export const readElements = xml =>
    [...xml.matchAll(/<([\w-]+)((?:\s+[\w:-]+="[^"]*")*)\s*(?:\/>|>([^<]*)<\/\1>)/g)].map(([, name, attributes, text = '']) => ({
        name,
        attributes: Object.fromEntries(
            [...attributes.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, key, value]) => [key, decode(value)])
        ),
        text: decode(text).trim()
    }))

export const CONTROL_REFUSED = 'The Roku refuses commands from the network. On the Roku, open Settings > System > ' +
    'Advanced system settings > Control by mobile apps > Network access and choose Enabled'

export class Ecp {

    /** @param {{host: string, port?: number, timeoutMs?: number}} options */
    constructor({host, port = 8060, timeoutMs}) {
        this.origin = `http://${host}:${port}/`
        this.timeoutMs = timeoutMs
    }

    /**
     * @param {string} path
     * @param {string} [method]
     */
    async request(path, method = 'GET') {
        const {status, body} = await fetchFrom(new URL(path, this.origin), {method, timeoutMs: this.timeoutMs})
        if (status === 401 || status === 403) {
            throw new TvError(TV_ERRORS.CONTROL_REFUSED, CONTROL_REFUSED)
        }
        if (status < 200 || status >= 300) {
            // Not what was typed: this goes to the log.
            throw new Error(`The Roku answered "${path.replace(/Lit_.*/, 'Lit_')}" with HTTP ${status}`)
        }
        return body.toString('utf8')
    }

    /** @returns {Promise<Record<string, string>>} */
    async deviceInfo() {
        const xml = await this.request('query/device-info').catch(error => {
            // With network access disabled some software answers this one like an unknown page.
            throw /HTTP 4\d\d$/.test(error.message) ? new TvError(TV_ERRORS.CONTROL_REFUSED, CONTROL_REFUSED) : error
        })
        return Object.fromEntries(readElements(xml).map(({name, text}) => [name, text]))
    }

    async apps() {
        return readElements(await this.request('query/apps'))
            .filter(({name}) => name === 'app')
            .map(({attributes, text}) => ({id: attributes.id, name: text, version: attributes.version || ''}))
    }

    /**
     * The app on the screen, which is empty for the home screen.
     *
     * @returns {Promise<{id: string, name: string}>}
     */
    async activeApp() {
        const app = readElements(await this.request('query/active-app')).find(({name}) => name === 'app')
        return app?.attributes.id ? {id: app.attributes.id, name: app.text} : {id: '', name: ''}
    }

    /** @param {string} key a name from Roku's key list */
    press(key) {
        return this.request(`keypress/${key}`, 'POST')
    }

    /** @param {string} character */
    type(character) {
        return this.request(`keypress/Lit_${encodeURIComponent(character)}`, 'POST')
    }

    /** @param {string} id */
    launch(id) {
        return this.request(`launch/${encodeURIComponent(id)}`, 'POST')
    }
}
