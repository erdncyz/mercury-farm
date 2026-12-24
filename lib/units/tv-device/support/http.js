// HTTP for the small web servers inside the TVs. Every request gets a connection of its own:
// these servers drop idle ones without a word, and a key press must not be sent twice.
import http from 'node:http'
import https from 'node:https'
import {createHash, randomBytes} from 'node:crypto'

const TIMEOUT_MS = 5000
const MAX_BODY_BYTES = 32 * 1024 * 1024

/**
 * @typedef {{status: number, headers: http.IncomingHttpHeaders, body: Buffer}} Answer
 * @typedef {{
 *   method?: string,
 *   headers?: Record<string, string>,
 *   body?: Buffer | string,
 *   timeoutMs?: number
 * }} RequestOptions
 */

/**
 * @param {string | URL} url
 * @param {RequestOptions} [options]
 * @returns {Promise<Answer>}
 */
export const fetchFrom = (url, {method = 'GET', headers, body, timeoutMs = TIMEOUT_MS} = {}) =>
    new Promise((resolve, reject) => {
        const target = new URL(url)
        const {request} = target.protocol === 'https:' ? https : http
        // Only pictures come over https, from LG TVs, which sign their certificates themselves.
        const req = request(target, {method, headers, agent: false, rejectUnauthorized: false}, res => {

            /** @type {Buffer[]} */
            const chunks = []
            let size = 0
            res.on('data', chunk => {
                size += chunk.length
                if (size > MAX_BODY_BYTES) {
                    req.destroy(new Error(`The answer of ${target.host} is too large`))
                    return
                }
                chunks.push(chunk)
            })
            res.on('error', fail)
            res.on('end', () => {
                clearTimeout(timer)
                resolve({status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks)})
            })
        })
        const fail = error => {
            clearTimeout(timer)
            reject(error)
        }
        const timer = setTimeout(
            () => req.destroy(new Error(`${target.host} did not answer within ${timeoutMs / 1000} seconds`)), timeoutMs
        )
        req.on('error', fail)
        req.end(body)
    })

const md5 = text => createHash('md5').update(text).digest('hex')

/** @param {string} [header] the WWW-Authenticate header */
const readChallenge = (header = '') => {
    if (!/^digest\s/i.test(header)) {
        return null
    }

    /** @type {Record<string, string>} */
    const fields = {}
    for (const [, name, quoted, plain] of header.slice(7).matchAll(/(\w+)\s*=\s*(?:"([^"]*)"|([^\s,]+))/g)) {
        fields[name.toLowerCase()] = quoted ?? plain
    }
    return fields.nonce ? fields : null
}

/** A web page behind HTTP digest login, which is what the developer page of a Roku is. */
export class DigestClient {

    /** @type {Record<string, string> | null} */
    #challenge = null
    #uses = 0

    /**
     * @param {{origin: string, loginPath: string, username: string, password: string}} options
     *   `loginPath` is a page that asks for the password
     */
    constructor({origin, loginPath, username, password}) {
        this.origin = origin
        this.loginPath = loginPath
        this.username = username
        this.password = password
    }

    #authorization(method, uri) {
        const {realm = '', nonce, qop, opaque, algorithm} = /** @type {Record<string, string>} */ (this.#challenge)
        const secret = md5(`${this.username}:${realm}:${this.password}`)
        const target = md5(`${method}:${uri}`)
        const parts = [
            `username="${this.username}"`, `realm="${realm}"`, `nonce="${nonce}"`, `uri="${uri}"`
        ]
        if (qop) {
            const count = (++this.#uses).toString(16).padStart(8, '0')
            const cnonce = randomBytes(8).toString('hex')
            parts.push('qop=auth', `nc=${count}`, `cnonce="${cnonce}"`,
                `response="${md5(`${secret}:${nonce}:${count}:${cnonce}:auth:${target}`)}"`)
        }
        else {
            parts.push(`response="${md5(`${secret}:${nonce}:${target}`)}"`)
        }
        if (algorithm) {
            parts.push(`algorithm=${algorithm}`)
        }
        if (opaque) {
            parts.push(`opaque="${opaque}"`)
        }
        return `Digest ${parts.join(', ')}`
    }

    /**
     * Answers with status 401 only when the TV refuses the password.
     *
     * @param {string} path
     * @param {RequestOptions} [options]
     */
    async request(path, options = {}) {
        const url = new URL(path, this.origin)
        const uri = url.pathname + url.search
        const {method = 'GET', headers} = options
        const learn = answer => {
            this.#challenge = readChallenge(answer.headers['www-authenticate'])
            this.#uses = 0
            return this.#challenge
        }
        const send = () => fetchFrom(url, {
            ...options, headers: {...headers, Authorization: this.#authorization(method, uri)}
        })

        if (!this.#challenge) {
            // Asked without a body first, so that an app package is not sent twice.
            const answer = await fetchFrom(new URL(this.loginPath, this.origin), {method: 'HEAD'})
            if (!learn(answer)) {
                return answer.status === 401 ? answer : fetchFrom(url, options)
            }
            return send()
        }

        const answer = await send()
        // The TV forgets a login after a while; a second 401 means that the password is wrong.
        return answer.status === 401 && learn(answer) ? send() : answer
    }
}
