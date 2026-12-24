import util from 'util'
import url from 'url'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import { createReadStream, createWriteStream } from 'fs'
import { unlink } from 'fs/promises'
import temp from 'tmp-promise'
import { finished } from 'stream/promises'
import https from "https"
import http from "http"
import FormData from 'form-data'
import { Readable } from 'stream'

interface StorageOptions {
    storageUrl: string
    serial: string
}

interface FileMetadata {
    // The storage only accepts a known user, so every caller has to pass this on
    jwt: string | undefined
    filename?: string
    contentType?: string
    [key: string]: any
}

interface UploadedFile {
    href: string
    [key: string]: any
}

interface DownloadedFile {
    path: string
    cleanup: () => Promise<void>
}

interface UploadOptions {
    url: string
    headers?: Record<string, string>
}

// How long an upload may stand still. nginx saves the whole body before it passes
// it on, so a large file leaves the connection quiet for a while.
const UPLOAD_IDLE_TIMEOUT = 2 * 60 * 1000

function uploadFile(
    options: UploadOptions,
    stream: Readable,
    meta: FileMetadata
): Promise<{ statusCode: number; body: string }> {
    return new Promise((resolve, reject) => {
        const parsedUrl = new URL(options.url)
        const protocol = parsedUrl.protocol === 'https:' ? https : http

        const form = new FormData()
        form.append('file', stream, meta)

        const requestOptions: http.RequestOptions = {
            hostname: parsedUrl.hostname,
            port: parsedUrl.port,
            path: parsedUrl.pathname + parsedUrl.search,
            method: 'POST',
            timeout: UPLOAD_IDLE_TIMEOUT,
            headers: {
                ...options.headers,
                ...form.getHeaders()
            }
        }

        const req = protocol.request(requestOptions, (res) => {
            const chunks: Buffer[] = []

            res.on('data', (chunk) => {
                chunks.push(chunk)
            })

            res.on('end', () => {
                const body = Buffer.concat(chunks).toString()
                resolve({
                    statusCode: res.statusCode || 500,
                    body
                })
            })

            res.on('error', reject)
        })

        req.on('error', (err: NodeJS.ErrnoException) => {
            // A refused "localhost" fails on IPv4 and IPv6 at once, without a message
            reject(err.message ? err : new Error('connect ' + err.code))
        })

        req.on('timeout', () => {
            req.destroy(new Error('Storage upload stood still for too long'))
        })

        // The device can stop halfway through a file. Nobody listening to that
        // would end the whole device process.
        form.on('error', (err) => {
            req.destroy(err)
        })

        form.pipe(req)
    })
}

export default syrup.serial()
    .define((options: StorageOptions) => {
        const log = logger.createLogger('base-device:support:storage')

        const plugin = {
            store: async (type: string, stream: Readable, meta: FileMetadata): Promise<UploadedFile> => {
                const uploadUrl = url.resolve(options.storageUrl, util.format('s/upload/%s', type))
                const headers = {
                    internal: 'Internal ' + meta.jwt
                }

                try {
                    const { statusCode, body } = await uploadFile(
                        { url: uploadUrl, headers },
                        stream,
                        meta
                    )

                    if (statusCode !== 201) {
                        log.error('Upload to %s failed: HTTP %s', uploadUrl, statusCode)
                        log.debug(body)
                        throw new Error(util.format('Upload to %s failed: HTTP %s', uploadUrl, statusCode))
                    }

                    const result = JSON.parse(body)
                    log.info('Uploaded to %s', result.resources.file.href)
                    return result.resources.file
                } catch (err: any) {
                    if (err instanceof SyntaxError) {
                        log.error('Invalid JSON in response, err: %s', err)
                        throw err
                    }
                    log.error('Upload to %s failed: %s', uploadUrl, err.stack)
                    throw err
                } finally {
                    // An upload that failed leaves its file or device connection open
                    stream.destroy()
                }
            },

            storeByPath: (path: string, type: string, meta: FileMetadata): Promise<UploadedFile> =>
                plugin.store(type, createReadStream(path), meta),

            get: async (href: string, channel: string, jwt: string): Promise<Readable> => {
                const address = new URL(href, options.storageUrl)

                // An app can come from any server. The user's token is only for Mercury's own storage.
                const own = address.origin === new URL(options.storageUrl).origin
                const res = await fetch(address, own ? {
                    headers: {
                        channel,
                        Authorization: `Bearer ${jwt}`,
                        device: options.serial
                    }
                } : {}).catch((err: any) => {
                    // The error itself only says "fetch failed"
                    throw Error(`Could not download file. ${err.cause?.message || err.cause?.code || err.message}`)
                })

                log.info('Reading %s returned: %s', address, res.status)

                if (res.status >= 300) {
                    const text = (await res.text()).slice(0, 200)
                    throw Error(`Could not download file. Server returned status = ${res.status}, ${text}`)
                }
                if (res.body === null) {
                    throw Error(`Could not download file. Server returned no body and status = ${res.status}`)
                }

                return Readable.fromWeb(res.body as any)
            },

            download: async (
                href: string,
                channel: string,
                jwt: string,
                localPath?: string,
                name?: string
            ): Promise<DownloadedFile> => {
                const fileStream = await plugin.get(href, channel, jwt)
                const file = (localPath && { path: localPath }) || await temp.file(name ? { name } : {})
                const writeStream = createWriteStream(file.path)

                log.info('Downloading to %s', file.path)

                await finished(fileStream.pipe(writeStream))

                return {
                    path: file.path,
                    cleanup: () =>
                        (file as any)?.cleanup ? (file as any).cleanup() : unlink(file.path)
                }
            }
        }

        return plugin
    })
