import fs from 'node:fs'
import {rm} from 'node:fs/promises'
import request from 'postman-request'
import * as temp from 'temp'

/** Saves what is at the address as a new file, which the caller removes. No file stays behind when it fails. */
export default (async function download(url, options, headers) {
    const path = temp.path(options)
    const source = request(url, {headers})
    const file = fs.createWriteStream(path)
    try {
        return await new Promise((resolve, reject) => {
            source.on('error', reject)
            source.on('response', response => {
                const {statusCode} = response
                if (statusCode >= 400) {
                    reject(Object.assign(new Error(`The server answered with HTTP ${statusCode}`), {statusCode}))
                }
                file.on('finish', () => {
                    // The library ends the file the same way when the connection breaks off.
                    if (response.complete) {
                        resolve({path})
                    }
                    else {
                        reject(new Error('The connection ended before the whole file was there'))
                    }
                })
            })
            file.on('error', reject)
            source.pipe(file)
        })
    }
    catch (error) {
        source.abort()
        file.destroy()
        if (!file.closed) {
            // Before that, a file that is still being opened would appear again after its removal.
            await new Promise(resolve => file.once('close', () => resolve(null)))
        }
        await rm(path, {force: true})
        throw error
    }
})
