import http from 'http'
import {existsSync} from 'node:fs'
import express from 'express'
import bodyParser from 'body-parser'
import serveStatic from 'serve-static'
import logger from '../../util/logger.js'
import noStore from '../../util/no-store.js'
import * as pathutil from '../../util/pathutil.cjs'
import rateLimitConfig from '../ratelimit/index.js'
import {staticCacheControl} from './static-cache.js'
import * as markdownServe from 'markdown-serve'
export default (async function (options) {
    const log = logger.createLogger('app')
    let app = express()
    try {
        const Sentry = await import('@sentry/node')

        Sentry.setupExpressErrorHandler(app)
    }
    catch {
        log.error('Could not add sentry error handler')
    }
    app.use(function (req, res, next) {
        res.setHeader('X-mercury-unit', 'app')
        next()
    })
    app.use('/app/api/v1', noStore)
    app.get('/debug-sentry', function mainHandler(req, res) {
        throw new Error('My first Sentry error!')
    })
    let server = http.createServer(app)
    app.use('/static/wiki', markdownServe.middleware({
        rootDirectory: pathutil.root('node_modules/@devicefarmer/stf-wiki'),
        view: 'docs'
    }))
    app.set('strict routing', true)
    app.set('case sensitive routing', true)
    app.set('trust proxy', true)
    app.use(rateLimitConfig)

    app.get('/auth', function (req, res) {
        res.redirect(options.authUrl)
    })

    const staticOptions = {
        fallthrough: true,
        setHeaders: (res, path) => {
            const cacheControl = staticCacheControl(path)
            if (cacheControl) {
                res.setHeader('Cache-Control', cacheControl)
            }
            if (path.endsWith('.html')) {
                res.setHeader('Pragma', 'no-cache')
                res.setHeader('Expires', '0')
            }
        }
    }

    // Serve the same entry point while keeping the admin path in the browser for the router.
    app.get(['/log', '/log/', '/usage', '/usage/'], (req, res) => {
        const index = pathutil.reactFrontend('dist/index.html')
        staticOptions.setHeaders(res, index)
        res.sendFile(index)
    })
    app.use('/', serveStatic(pathutil.reactFrontend('dist'), staticOptions))
    app.use('/assets', serveStatic(pathutil.reactFrontend('dist/assets'), staticOptions))
    app.use('/locales', serveStatic(pathutil.reactFrontend('dist/locales'), staticOptions))

    app.get('/app/api/v1/auth_url', function (req, res) {
        res.send({
            authUrl: options.authUrl
        })
    })

    // This needs to be before the csrf() middleware or we'll get nasty
    // errors in the logs. The dummy endpoint is a hack used to enable
    // autocomplete on some text fields.
    app.all('/app/api/v1/dummy', function (req, res) {
        res.send('OK')
    })
    app.use(bodyParser.json())

    app.use((req, res, next) => {
        if (!req.path.includes('api')) {
            // JS bundle/chunk missing (likely due to stale cached HTML)
            // Send a script to force the browser to reload the page and fetch the new HTML.
            if (req.path.endsWith('.js') && req.path.startsWith('/assets/')) {
                const reloadScript = `
                    console.warn("Stale chunk requested: ${req.path}. Forcing cache-busted reload.");
                    if(typeof window !== "undefined") {
                        var url = new URL(window.location.href);
                        // Prevent infinite reload loops if asset is permanently unavailable.
                        if (url.searchParams.get("stale-reload") === "1") {
                            console.error("Stale chunk reload already attempted once. Stopping auto-reload loop.");
                        } else {
                            url.searchParams.set("stale-reload", "1");
                            url.searchParams.set("v", Date.now());
                            window.location.replace(url.toString());
                        }
                    }
                `;
                res.type('application/javascript').status(200).send(reloadScript)
                return
            }

            if (!existsSync(pathutil.reactFrontend('dist/index.html'))) {
                res.status(500).send('Frontend build not found in "ui" folder')
            }
            // The page keeps its own addresses behind a "#". Whoever leaves that out gets there too.
            else if (req.accepts(['json', 'html']) === 'html') {
                res.redirect(`/#${req.url}`)
            }
            else {
                res.sendStatus(404)
            }
            return
        }
        next()
    })

    server.listen(options.port)
    log.info('Listening on port %d', options.port)
})
