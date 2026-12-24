import * as yauzl from 'yauzl'

const MAX_MANIFEST = 1024 * 1024

/** Where each kind of package names its app. */
const MANIFESTS = {
    // Web apps (.wgt)
    'config.xml': /<tizen:application\b[^>]*?\sid\s*=\s*["']([^"']+)["']/,
    // Native and .NET apps (.tpk)
    'tizen-manifest.xml': /<(?:ui|service|widget)-application\b[^>]*?\sappid\s*=\s*["']([^"']+)["']/
}

/**
 * The id under which the TV will know the app of a package.
 * @param {string} path
 * @returns {Promise<string>}
 */
export const readPackageId = path => new Promise((resolve, reject) => {
    const refuse = () => reject(new Error('INSTALL_ERROR_INVALID_PACKAGE'))

    yauzl.open(path, {lazyEntries: true}, (err, zip) => {
        if (err) {
            return refuse()
        }
        zip.on('error', refuse)
        zip.on('end', refuse)
        zip.on('entry', entry => {
            const pattern = MANIFESTS[entry.fileName]
            if (!pattern || entry.uncompressedSize > MAX_MANIFEST) {
                return zip.readEntry()
            }
            zip.openReadStream(entry, (streamErr, stream) => {
                if (streamErr) {
                    return refuse()
                }

                // Not `stream/consumers`: these streams never report that they are closed.
                const chunks = []
                stream.on('data', chunk => chunks.push(chunk))
                stream.on('error', refuse)
                stream.on('end', () => {
                    zip.close()
                    const id = pattern.exec(Buffer.concat(chunks).toString())?.[1]
                    if (id) {
                        resolve(id)
                    }
                    else {
                        refuse()
                    }
                })
            })
        })
        zip.readEntry()
    })
})
