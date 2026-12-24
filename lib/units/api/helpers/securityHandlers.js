
import dbapi from '../../../db/api.js'
import * as jwtutil from '../../../util/jwtutil.js'
import logger from '../../../util/logger.js'
import * as apiutil from '../../../util/apiutil.js'

const log = logger.createLogger('api:helpers:securityHandlers')
let upsertQueue

// A token is touched at most once a minute per API process, so busy CI jobs do not write on every request.
const TOUCH_INTERVAL_MS = 60 * 1000
const MAX_TRACKED_TOKENS = 5000
const lastTouched = new Map()

export function touchAccessTokenThrottled(value, now = Date.now(), touch = dbapi.touchAccessToken) {
    const previous = lastTouched.get(value)
    if (previous && now - previous < TOUCH_INTERVAL_MS) {
        return false
    }
    if (lastTouched.size >= MAX_TRACKED_TOKENS) {
        lastTouched.clear()
    }
    lastTouched.set(value, now)
    Promise.resolve()
        .then(() => touch(value))
        .catch(err => log.warn('Could not record access token use: %s', err?.message || err))
    return true
}

// Specifications: https://tools.ietf.org/html/rfc6750#section-2.1
async function accessTokenAuth(req, res, next) {
    let operationTag
    if (req.operationDoc) {
        operationTag = req.operationDoc.tags
    }
    else {
        operationTag = 'not-swagger'
    }


    const isNotAllowed = (user) => !user || (
        user.privilege === apiutil.USER && operationTag.indexOf('admin') > -1
    )
    const forbidden = {
        status: 403,
        message: 'Forbidden: privileged operation (admin)'
    }

    if (req.headers.authorization) {
        const authHeader = req.headers.authorization.split(' ')
        const format = authHeader[0]
        const tokenId = authHeader[1]
        if (format !== 'Bearer') {
            log.error('Invalid Header Format')
            throw {
                status: 401,
                message: 'Authorization header should be in "Bearer $AUTH_TOKEN" format'
            }
        }
        if (!tokenId) {
            log.error('Bad Access Token Header or missed cookie')
            throw {
                status: 401,
                message: 'No Credentials'
            }
        }

        let data
        try {
            data = jwtutil.decode(tokenId, req.options.secret)
        }
        catch(e) {
            const token = await dbapi.loadAccessTokenById(tokenId)
            if (!token) {
                throw {
                    status: 401,
                    message: 'Unknown token'
                }
            }
            data = jwtutil.decode(token.jwt, req.options.secret)
        }

        if (!data?.email) {
            throw {
                status: 401,
                message: 'Bad token'
            }
        }

        // Session JWTs from the web UI match no access token, so only API tokens get a "last used" date.
        touchAccessTokenThrottled(tokenId)

        await upsertQueue
        let user = await dbapi.loadUser(data.email)

        if (user) {
            // Only promote: an admin granted in Mercury keeps the role even when the
            // directory does not list them, and a revoked admin returns only while
            // the directory still names them. Runs before the admin check so the
            // first admin-only request already succeeds.
            if (data.ldapAdmin === true && user.privilege === apiutil.USER) {
                log.info('Granting admin to "%s" from the LDAP directory', data.email)
                user = await dbapi.grantAdmin(data.email) || user
            }
            if (isNotAllowed(user)) {
                throw forbidden
            }
            req.user = user
            req.internalJwt = tokenId
            return true
        }
        else {
            // Solve the problem with asynchronous requests (db duplicate key)
            // when we get many requests that require upsert (updateOne -> not modified -> insert)
            const saved = (upsertQueue || Promise.resolve()).then(() => dbapi.saveUserAfterLogin({
                name: data.name,
                email: data.email,
                ip: req.ip,
                ...(data.privilege && {privilege: data.privilege})
            })).catch((/** @type {Error} */ err) => {
                if (err?.message && !err?.message?.includes('duplicate')) {
                    throw err
                }
            })
            // What goes wrong here is this request's problem, not that of all requests after it.
            upsertQueue = saved.catch(() => {})

            await saved

            const user = await dbapi.loadUser(data.email)
            if (isNotAllowed(user)) {
                throw forbidden
            }

            req.user = user
            req.internalJwt = tokenId
            return true
        }
    }

    else if (req.headers.internal) {
        let authHeader = req.headers.internal.split(' ')
        let format = authHeader[0]
        let tokenId = authHeader[1]
        if (format !== 'Internal') {
            throw {
                status: 401,
                message: 'Authorization header should be in "Internal $AUTH_TOKEN" format'
            }
        }
        if (!tokenId) {
            log.error('Bad Access Token Header')
            throw {
                status: 401,
                message: 'Bad Credentials'
            }
        }
        const data = jwtutil.decodeUntrusted(tokenId, req.options.secret)
        if (!data) {
            throw {
                status: 401,
                message: 'Bad JWT'
            }
        }
        const user = await dbapi.loadUser(data.email)
        if (!user) {
            throw {
                status: 401,
                message: 'Unknown user'
            }
        }
        if (isNotAllowed(user)) {
            throw forbidden
        }
        req.user = user
        return true
    }
    else {
        throw {
            status: 401,
            message: 'Requires Authentication'
        }
    }
}

/**
 * Answers a request that accessTokenAuth() did not let through. What it refuses has a status;
 * anything else went wrong on this side, such as a database that does not answer.
 *
 * @param {import('express').Response} res
 * @param {any} err
 */
export function refuse(res, err) {
    if (!err.status) {
        apiutil.internalError(res, 'Could not check who sent a request', err)
        return
    }
    res.status(err.status).json({message: err.message})
}
export {accessTokenAuth}
export default {
    accessTokenAuth: accessTokenAuth
}
