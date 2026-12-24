// What Mercury has to remember about a TV: the key an LG TV gave it, and the login of its Developer Mode.
import {randomUUID} from 'node:crypto'
import {constants, existsSync, readFileSync} from 'node:fs'
import {access, mkdir, rename, rm, writeFile} from 'node:fs/promises'
import {join} from 'node:path'

export class TvStore {

    /** @param {string} directory */
    constructor(directory) {
        this.directory = directory
    }

    /**
     * @param {string} serial
     * @param {string} kind the ending of the file
     */
    path(serial, kind) {
        return join(this.directory, `${serial.replace(/[^\w-]/g, '_')}.${kind}`)
    }

    /** Fails when nothing can be kept, before a person is asked for something that would be lost. */
    async prepare() {
        try {
            await mkdir(this.directory, {recursive: true, mode: 0o700})
            await access(this.directory, constants.W_OK)
        }
        catch (/** @type {any} */ error) {
            throw new Error(`Mercury cannot keep the keys of the TVs in ${this.directory}: ${error.message}`)
        }
    }

    has(serial, kind) {
        return existsSync(this.path(serial, kind))
    }

    /** @returns {string | null} */
    read(serial, kind) {
        try {
            return readFileSync(this.path(serial, kind), 'utf8')
        }
        catch {
            return null
        }
    }

    /**
     * @param {string} serial
     * @param {string} kind
     * @param {string | Buffer} content
     */
    async write(serial, kind, content) {
        await this.prepare()
        const path = this.path(serial, kind)
        const draft = `${path}.${randomUUID()}`
        // These are logins: nobody else on this computer may read them.
        await writeFile(draft, content, {mode: 0o600})
        await rename(draft, path)
    }

    remove(serial, kind) {
        return rm(this.path(serial, kind), {force: true})
    }
}
