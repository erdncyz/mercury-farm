// @ts-nocheck
import fs from 'fs'
import http from 'http'
import {X509Certificate} from 'crypto'
import express from 'express'
import passport from 'passport'
import {Strategy as SamlStrategy} from '@node-saml/passport-saml'
import bodyParser from 'body-parser'
import logger from '../../util/logger.js'
import * as urlutil from '../../util/urlutil.js'
import * as jwtutil from '../../util/jwtutil.js'
import rateLimitConfig from '../ratelimit/index.js'
import db from '../../db/index.js'
import dbapi from '../../db/api.js'
import {ONE_DAY} from '../../util/apiutil.js'

// Where Entra ID and AD FS put the email.
const EMAIL_CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress'
const EMAIL_NAME_ID = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress'

// The library fills in profile.email from the email and mail attributes.
const emailOf = function(profile) {
    return profile.email || profile[EMAIL_CLAIM] ||
        profile.nameIDFormat === EMAIL_NAME_ID && profile.nameID
}

// As text, the certificate is PEM, a PEM file encoded as base64 (one line in
// variables.env) or the base64 from the identity provider's metadata.
const readCertificate = function({cert, certPath}) {
    const data = cert ?
        Buffer.from(cert, cert.includes('-----BEGIN') ? 'utf8' : 'base64') :
        fs.readFileSync(certPath)
    return new X509Certificate(data).toString()
}

export default (async function(options) {
    var log = logger.createLogger('auth-saml2')
    if (!options.saml.cert && !options.saml.certPath) {
        log.fatal('Missing --saml-id-provider-cert or --saml-id-provider-cert-path: ' +
            'the certificate that verifies the identity provider\'s signatures')
        process.exit(1)
    }
    var idpCert
    try {
        idpCert = readCertificate(options.saml)
    }
    catch (err) {
        log.fatal('Cannot read the identity provider certificate as PEM or base64: %s', err.message)
        process.exit(1)
    }
    var app = express()
    var server = http.createServer(app)

    await db.connect()

    app.use(function(req, res, next) {
        res.setHeader('X-mercury-unit', 'auth-saml2')
        next()
    })
    app.set('strict routing', true)
    app.set('case sensitive routing', true)
    app.use(bodyParser.urlencoded({extended: false}))
    app.use(passport.initialize())
    app.use(rateLimitConfig)
    // passport.authenticate() below sends every later route to the identity provider.
    app.get('/auth/contact', function(req, res) {
        dbapi.getRootGroup().then(function(group) {
            res.status(200)
                .json({
                    success: true,
                    contact: group.owner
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
    app.get('/auth/docs', function(req, res) {
        res.status(200)
            .json({
                success: true,
                docsUrl: options.docsUrl
            })
    })
    passport.serializeUser(function(user, done) {
        done(null, user)
    })
    passport.deserializeUser(function(user, done) {
        done(null, user)
    })
    var verify = function(profile, done) {
        return done(null, profile)
    }
    var mySamlStrategy = new SamlStrategy({
        entryPoint: options.saml.entryPoint,
        issuer: options.saml.issuer,
        idpCert,
        identifierFormat: EMAIL_NAME_ID,
        // URL drops the :443 of the installed system's --app-url. Identity providers compare
        // this address with the one registered there, port included.
        callbackUrl: options.saml.callbackUrl || new URL('/auth/saml/callback', options.appUrl).href,
        // Many identity providers sign only the assertion, others only the response around
        // it. With these off, one valid signature is enough and a response without is refused.
        wantAuthnResponseSigned: false,
        wantAssertionsSigned: false,
        // Otherwise the request insists on a password sign-in, and Entra ID refuses people
        // who signed in another way, such as Windows or MFA (AADSTS75011).
        disableRequestedAuthnContext: true
    }, verify)
    app.get('/auth/saml/metadata', function(req, res) {
        res.type('application/xml')
        res.send((mySamlStrategy.generateServiceProviderMetadata()))
    })
    passport.use(mySamlStrategy)
    app.use(passport.authenticate('saml', {
        failureRedirect: '/auth/saml/',
        session: false
    }))
    app.post('/auth/saml/callback', function(req, res) {
        const email = emailOf(req.user)
        if (email) {
            res.redirect(urlutil.addParams(options.appUrl, {
                jwt: jwtutil.encode({
                    payload: {
                        email,
                        name: email.split('@', 1).join('')
                    },
                    secret: options.secret,
                    header: {
                        exp: Date.now() + ONE_DAY
                    }
                })
            }))
        }
        else {
            log.warn('Missing email in profile: got attributes [%s] and a NameID in format %s',
                Object.keys(req.user.attributes || {}).join(', '), req.user.nameIDFormat)
            // Not back to the login: an open session at the identity provider returns here at once.
            res.status(403).send('Your identity provider signed you in, but it did not send your email address. ' +
                'Ask your administrator to send it to Mercury as the "email" attribute.')
        }
    })
    server.listen(options.port)
    log.info('Listening on port %d', options.port)
})
