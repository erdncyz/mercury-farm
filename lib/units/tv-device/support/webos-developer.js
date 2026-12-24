// LG's Developer Mode: an SSH login as "prisoner", who may install and remove developer apps.
import {spawn} from 'node:child_process'
import {createPrivateKey} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {fetchFrom} from './http.js'
import {TV_ERRORS, TvError} from './tv-error.js'

const COMMAND_TIMEOUT_MS = 30_000
const UPLOAD_TIMEOUT_MS = 10 * 60_000
const INSTALL_TIMEOUT_MS = 5 * 60_000

const DIRECTORY = '/media/developer/temp'
// Newer software keeps the installer out of /tmp.
const PACKAGE = `${DIRECTORY}/mercury.ipk`
const APP_ID = /^[a-z0-9][a-z0-9.+-]*$/i
const NOT_ENOUGH_SPACE = -5

/**
 * The answers in the output of luna-send-pub. A long one spans several lines.
 *
 * @param {string} output
 * @returns {Record<string, any>[]}
 */
export const readAnswers = output => {
    const answers = []
    let text = ''
    for (const line of output.split('\n')) {
        if (!text && !line.trimStart().startsWith('{')) {
            continue
        }
        text += line
        try {
            answers.push(JSON.parse(text))
            text = ''
        }
        catch {
            // The rest of it is still to come.
        }
    }
    return answers
}

/**
 * How an installation or a removal ended, as far as the answers say so already.
 *
 * @param {Record<string, any>[]} answers
 * @param {RegExp} success the state that means it is done
 * @returns {{error?: string} | undefined}
 */
export const readOutcome = (answers, success) => {
    for (const {returnValue, errorText, details = {}} of answers) {
        const state = String(details.state ?? '')
        if (returnValue === false || /fail/i.test(state)) {
            return {
                error: details.errorCode === NOT_ENOUGH_SPACE ?
                    'The TV has not enough free space' :
                    details.reason || errorText || details.errorText || state || 'The TV gave no reason'
            }
        }
        if (success.test(state)) {
            return {}
        }
    }
}

export class WebosDeveloper {

    /**
     * @param {{
     *   host: string, passphrase?: string,
     *   store: import('./tv-store.js').TvStore,
     *   ports?: {ssh?: number, key?: number}
     * }} options
     */
    constructor({host, passphrase = '', store, ports = {}}) {
        this.host = host
        this.passphrase = passphrase
        this.store = store
        this.sshPort = ports.ssh || 9922
        this.keyUrl = `http://${host}:${ports.key || 9991}/webos_rsa`

        /** The files of the login are kept under it. */
        this.serial = ''
    }

    /**
     * The TV hands out the key of this login while Key Server is on in its Developer Mode app.
     * Only the passphrase on its screen opens the key, which also proves that this is that TV.
     */
    async #fetchKey() {
        const {status, body} = await fetchFrom(this.keyUrl).catch(error => {
            throw error.code === 'ECONNREFUSED' ?
                new TvError(TV_ERRORS.DEVELOPER_MODE_OFF,
                    'The TV does not hand out its Developer Mode key; turn on Dev Mode Status and Key Server in its Developer Mode app') :
                error
        })
        if (status !== 200) {
            throw new Error(`The TV answered with HTTP ${status} instead of its Developer Mode key`)
        }
        let key
        try {
            key = createPrivateKey({key: body, passphrase: this.passphrase})
        }
        catch {
            throw new TvError(TV_ERRORS.SETUP_REFUSED,
                'The passphrase in MERCURY_LG_TVS does not open the Developer Mode key of this TV')
        }
        await this.store.write(this.serial, 'pem', key.export({type: 'pkcs1', format: 'pem'}))
        await this.store.remove(this.serial, 'hosts')
    }

    #arguments() {
        // ssh reads "%h" and the like in paths, and a space ends one unless it is quoted.
        const path = kind => this.store.path(this.serial, kind).replaceAll('%', '%%')
        return [
            '-F', '/dev/null',
            '-T',
            '-p', String(this.sshPort),
            '-l', 'prisoner',
            ...[
                // "-i" would look for the file under the quoted name.
                `IdentityFile="${path('pem')}"`,
                'BatchMode=yes',
                'IdentitiesOnly=yes',
                'ConnectTimeout=15',
                'ServerAliveInterval=15',
                // The TV that was seen first under this key, and no other.
                'StrictHostKeyChecking=accept-new',
                `UserKnownHostsFile="${path('hosts')}"`,
                'GlobalKnownHostsFile=/dev/null',
                'LogLevel=ERROR',
                // The server in the TV is old and knows nothing newer.
                'HostKeyAlgorithms=+ssh-rsa',
                'PubkeyAcceptedAlgorithms=+ssh-rsa',
                'KexAlgorithms=+diffie-hellman-group14-sha1,diffie-hellman-group1-sha1'
            ].flatMap(option => ['-o', option]),
            this.host.replace(/^\[|\]$/g, '')
        ]
    }

    /**
     * @param {string} command
     * @param {{input?: string, timeoutMs?: number, until?: (output: string) => boolean}} [options]
     *   `input` is a file to send, and `until` ends a command that would go on by itself
     * @returns {Promise<string>} what the command wrote
     */
    #ssh(command, {input, timeoutMs = COMMAND_TIMEOUT_MS, until} = {}) {
        return new Promise((resolve, reject) => {
            const child = spawn('ssh', [...this.#arguments(), command], {stdio: ['pipe', 'pipe', 'pipe']})
            let output = ''
            let problems = ''
            const end = settle => {
                clearTimeout(timer)
                child.kill()
                settle()
            }
            const timer = setTimeout(
                () => end(() => reject(new Error(`The TV did not finish within ${timeoutMs / 1000} seconds`))), timeoutMs
            )
            child.stdout.setEncoding('utf8').on('data', text => {
                output += text
                if (until?.(output)) {
                    end(() => resolve(output))
                }
            })
            child.stderr.setEncoding('utf8').on('data', text => {
                problems += text
            })
            child.on('error', (/** @type {NodeJS.ErrnoException} */ error) => end(() => reject(
                error.code === 'ENOENT' ? new Error('Installing on an LG TV needs the "ssh" program') : error
            )))
            child.on('close', code => end(() => {
                if (code === 0) {
                    resolve(output)
                }
                else if (/permission denied|host key verification failed|invalid format|error in libcrypto/i.test(problems)) {
                    reject(new TvError(TV_ERRORS.SETUP_REFUSED, 'The TV does not accept its earlier Developer Mode key'))
                }
                else if (code === 255 && /connection (refused|timed out)|operation timed out/i.test(problems)) {
                    reject(new TvError(TV_ERRORS.DEVELOPER_MODE_OFF,
                        'Developer Mode is off on this TV, or its session has ended; open the Developer Mode app on the TV'))
                }
                else {
                    reject(new Error(problems.trim() || `The TV ended the command with code ${code}`))
                }
            }))
            // When the connection ends too early, the exit code tells more than this error.
            child.stdin.on('error', () => {})
            if (input) {
                createReadStream(input).on('error', error => end(() => reject(error))).pipe(child.stdin)
            }
            else if (!until) {
                child.stdin.end()
            }
        })
    }

    async #login() {
        if (!this.passphrase) {
            throw new TvError(TV_ERRORS.SETUP_REQUIRED,
                'Mercury has no Developer Mode passphrase for this TV; add it to its address in MERCURY_LG_TVS')
        }
        const known = this.store.has(this.serial, 'pem')
        if (!known) {
            await this.#fetchKey()
        }
        const enter = () => this.#ssh(`/usr/bin/test -d ${DIRECTORY} || /bin/mkdir -p ${DIRECTORY}`)
        await enter().catch(async error => {
            if (!known || error.code !== TV_ERRORS.SETUP_REFUSED) {
                throw error
            }
            // Developer Mode was set up anew since the last time.
            await this.#fetchKey()
            await enter()
        })
    }

    /**
     * @param {string} method
     * @param {object} payload
     * @param {RegExp} success
     */
    async #manage(method, payload, success) {
        const outcomeOf = output => readOutcome(readAnswers(output), success)
        const outcome = outcomeOf(await this.#ssh(
            `/usr/bin/luna-send-pub -i luna://com.webos.appInstallService/dev/${method} '${JSON.stringify(payload)}'`,
            {timeoutMs: INSTALL_TIMEOUT_MS, until: output => Boolean(outcomeOf(output))}
        ))
        if (!outcome) {
            throw new Error('The TV did not say how it went')
        }
        if (outcome.error) {
            throw new Error(outcome.error)
        }
    }

    /**
     * @param {string} path a .ipk file
     * @param {{onSent?: () => void}} [options]
     */
    async install(path, {onSent} = {}) {
        await this.#login()
        try {
            await this.#ssh(`/bin/cat > ${PACKAGE}`, {input: path, timeoutMs: UPLOAD_TIMEOUT_MS})
            onSent?.()
            // LG's own tool sends this id for every app; the installer takes the real one from the package.
            await this.#manage('install', {id: 'com.ares.defaultName', ipkUrl: PACKAGE, subscribe: true}, /installed|^success/i)
        }
        finally {
            await this.#ssh(`/bin/rm -f ${PACKAGE}`).catch(() => {})
        }
    }

    /** @param {string} id */
    async uninstall(id) {
        if (!APP_ID.test(id)) {
            throw new Error(`"${id}" is not the id of an app`)
        }
        await this.#login()
        await this.#manage('remove', {id, subscribe: true}, /removed|^success/i)
    }
}
