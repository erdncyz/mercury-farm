// import * as jwtutil from '../../util/jwtutil.js'
// import * as urlutil from '../../util/urlutil.js'
// import dbapi from '../../db/api.js'
import {accessTokenAuth, refuse} from './helpers/securityHandlers.js'

const publicApiDocPaths = new Set([
    '/scheme',
    '/swagger.json',
    '/api/v1/scheme',
    '/api/v1/swagger.json'
])

function isPublicApiDocPath(req) {
    return publicApiDocPaths.has(req.path) || req.path.startsWith('/api/v1/docs')
}

export function auth(options) {
    return function(req, res, next) {
        if (isPublicApiDocPath(req)) {
            next()
            return
        }

        if (req.headers.authorization) { // needed for /app/api/v1/ requests
            req.options = {
                secret: options.secret
            }
            accessTokenAuth(req)
                .then(() => {
                    next()
                })
                .catch((err) => refuse(res, err))
        }
        // Someone who opened an address of the API in a browser gets the page to log in on. A program
        // would take that page for its answer.
        else if (req.accepts(['json', 'html']) === 'html') {
            res.redirect('/')
        }
        else {
            refuse(res, {status: 401, message: 'Requires Authentication'})
        }
    }
}
