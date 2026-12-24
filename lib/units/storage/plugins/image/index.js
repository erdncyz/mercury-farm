import http from 'http'
import util from 'util'
import {pipeline} from 'stream'
import _ from 'lodash'
import express from 'express'
import logger from '../../../../util/logger.js'
import * as requtil from '../../../../util/requtil.js'
import parseCrop from './param/crop.js'
import parseGravity from './param/gravity.js'
import get from './task/get.js'
import transform from './task/transform.js'
import rateLimitConfig from '../../../ratelimit/index.js'
import {accessTokenAuth} from '../../../api/helpers/securityHandlers.js'
import cookieSession from 'cookie-session'
import csrf from 'csurf'
export default (function(options) {
    var log = logger.createLogger('storage:plugins:image')
    var app = express()
    var server = http.createServer(app)
    // eslint-disable-next-line new-cap
    const route = express.Router()
    app.use(rateLimitConfig)
    app.use(cookieSession({
        name: options.ssid,
        keys: [options.secret]
    }))
    app.set('strict routing', true)
    app.set('case sensitive routing', true)
    app.set('trust proxy', true)
    app.use(csrf())
    app.use(route)
    route.get('/s/image/:id/:name', requtil.limit(options.concurrency, async function(req, res) {
        const {id, name} = req.params
        try {
            const crop = parseCrop(req.query.crop)
            const file = await get(util.format('/s/blob/%s/%s', id, name), options, req)
            const image = crop && await transform(file, {
                crop,
                gravity: parseGravity(req.query.gravity)
            })
            if (typeof req.query.download !== 'undefined') {
                res.attachment(name)
            }
            if (image) {
                res.type(image.info.format).send(image.data)
                return
            }
            res.set(_.pick(file.headers, 'content-type', 'content-length'))
            // Not awaited: a slow client must not hold up the queue.
            pipeline(file, res, function(err) {
                if (err) {
                    log.info('Stopped sending resource "%s": %s', id, err)
                }
            })
        }
        catch (err) {
            log.error('Unable to serve resource "%s": %s', id, err)
            res.status(500)
                .json({
                    success: false
                })
        }
    }))
    server.listen(options.port)
    log.info('Listening on port %d', options.port)
})
