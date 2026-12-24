import http from 'http'
import express from 'express'
import passport from 'passport'
import logger from '../../../util/logger.js'
import * as urlutil from '../../../util/urlutil.js'
import * as jwtutil from '../../../util/jwtutil.js'
import Strategy from './strategy.js'
import rateLimitConfig from '../../ratelimit/index.js'
import db from '../../../db/index.js'
import dbapi from '../../../db/api.js'
import {ONE_DAY} from '../../../util/apiutil.js'

// "example.com" is the domain with its subdomains, "@example.com" the domain alone.
const isInDomain = function(email, domain) {
    // A list, if the option is given twice. It matches nobody, and the log shows it.
    const wanted = String(domain).toLowerCase()
    // The character before the name counts: notexample.com ends with example.com, too.
    const endings = /^[@.]/.test(wanted) ? [wanted] : [`@${wanted}`, `.${wanted}`]
    return endings.some(ending => email.toLowerCase().endsWith(ending))
}

export default (async function(options) {
    var log = logger.createLogger('auth-oauth2')
    var app = express()
    var server = http.createServer(app)

    await db.connect()

    app.set('strict routing', true)
    app.set('case sensitive routing', true)
    app.get('/auth/contact', function(req, res) {
        dbapi.getRootGroup().then(function(group) {
            res.status(200)
                .json({
                    success: true,
                    contact: group?.owner
                })
        })
            .catch(function(err) {
                log.error('Unexpected error: %s', err)
                res.status(500)
                    .json({
                        success: false,
                        error: 'ServerError'
                    })
            })
    })
    function verify(accessToken, refreshToken, profile, done) {
        done(null, profile)
    }
    passport.use(new Strategy(options.oauth, verify))
    app.use(rateLimitConfig)
    app.use(passport.initialize())
    app.use(passport.authenticate('oauth2', {
        failureRedirect: '/auth/oauth/',
        session: false
    }))
    function isEmailAllowed(email) {
        if (email) {
            if (options.domain) {
                return isInDomain(email, options.domain)
            }
            return true
        }
        return false
    }
    app.get('/auth/oauth/callback', function(/** @type {any} */ req, res) {
        if (isEmailAllowed(req.user.email)) {
            res.redirect(urlutil.addParams(options.appUrl, {
                jwt: jwtutil.encode({
                    payload: {
                        email: req.user.email,
                        name: req.user.email.split('@', 1).join('')
                    },
                    secret: options.secret,
                    header: {
                        exp: Date.now() + ONE_DAY
                    }
                })
            }))
        }
        else {
            const {email} = req.user
            if (email) {
                log.warn('Refused an email outside the domain "%s"', options.domain)
            }
            else {
                log.warn('Missing email in profile: got the fields [%s]', Object.keys(req.user).join(', '))
            }
            // Not back to the login: an open session at the identity provider returns here at once.
            // As plain text, because the address comes from outside.
            res.status(403).type('text').send(email ?
                `You signed in as ${email}, but this address may not use Mercury.\n\nTo use another account, sign out ` +
                'at your identity provider and open Mercury again. If this is the right one, ask your administrator.' :
                'Your identity provider signed you in, but it did not send your email address.\n\n' +
                'Ask your administrator to have it sent to Mercury in the field "email".')
        }
    })
    server.listen(options.port)
    log.info('Listening on port %d', options.port)
})
