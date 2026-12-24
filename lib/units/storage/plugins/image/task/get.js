import http from 'http'
import https from 'https'
import util from 'util'
import _ from 'lodash'

// Resolves with the storage unit's response, which streams the file.
export default (function(path, options, req) {
    const url = new URL(path, options.storageUrl)
    const protocol = url.protocol === 'https:' ? https : http
    // The storage unit checks the caller's access, so their headers go along. Host is this unit's
    // own, and Range would bring back only a part of the picture.
    const headers = _.omit(req.headers, 'host', 'range')
    return new Promise(function(resolve, reject) {
        protocol.get(url, {headers}, function(res) {
            if (res.statusCode === 200) {
                resolve(res)
            }
            else {
                res.resume()
                reject(new Error(util.format('HTTP %d', res.statusCode)))
            }
        })
            .on('error', reject)
    })
})
