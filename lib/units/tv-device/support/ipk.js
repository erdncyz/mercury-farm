import {open} from 'node:fs/promises'
import {promisify} from 'node:util'
import {gunzip} from 'node:zlib'
import {TV_ERRORS, TvError} from './tv-error.js'

const MAX_CONTROL_BYTES = 1024 * 1024
const APP_ID = /^[a-z0-9][a-z0-9.+-]*$/i

const invalid = reason => new TvError(TV_ERRORS.INVALID_PACKAGE, `This is not an app for LG TVs: ${reason}`)

/** @param {Buffer} tar */
const findControl = tar => {
    for (let position = 0; position + 512 <= tar.length;) {
        const text = (start, length) => tar.toString('latin1', position + start, position + start + length).replace(/\0.*$/s, '')
        const name = text(0, 100)
        const size = parseInt(text(124, 12), 8)
        if (!name || Number.isNaN(size)) {
            break
        }
        if (name.replace(/^\.\//, '') === 'control') {
            return tar.toString('utf8', position + 512, position + 512 + size)
        }
        position += 512 + Math.ceil(size / 512) * 512
    }
    throw invalid('its description is missing')
}

/**
 * The id of the app in a .ipk, which is an "ar" archive with the description in a small tar of its own.
 *
 * @param {string} path
 * @returns {Promise<{id: string, version: string}>}
 */
export async function readIpk(path) {
    const file = await open(path)
    try {
        const read = async(position, length) => {
            const {buffer, bytesRead} = await file.read(Buffer.alloc(length), 0, length, position)
            return buffer.subarray(0, bytesRead)
        }
        if ((await read(0, 8)).toString('latin1') !== '!<arch>\n') {
            throw invalid('it is no .ipk file')
        }
        for (let position = 8; ;) {
            const header = (await read(position, 60)).toString('latin1')
            const name = header.slice(0, 16).trim().replace(/\/$/, '')
            const size = Number(header.slice(48, 58).trim() || NaN)
            if (header.length < 60 || !Number.isInteger(size) || size < 0) {
                throw invalid('its description is missing')
            }
            if (name === 'control.tar.gz') {
                if (size > MAX_CONTROL_BYTES) {
                    throw invalid('its description is too large')
                }
                const packed = await read(position + 60, size)
                const control = findControl(await promisify(gunzip)(packed, {maxOutputLength: MAX_CONTROL_BYTES}).catch(() => {
                    throw invalid('its description cannot be read')
                }))
                const field = key => new RegExp(`^${key}:[ \\t]*(\\S+)`, 'mi').exec(control)?.[1] || ''
                const id = field('Package')
                if (!APP_ID.test(id)) {
                    throw invalid('it has no app id')
                }
                return {id, version: field('Version')}
            }
            position += 60 + size + size % 2
        }
    }
    finally {
        await file.close()
    }
}
