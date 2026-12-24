import assert from 'node:assert/strict'
import {once} from 'node:events'
import http from 'node:http'
import test from 'node:test'
import express from 'express'
import dbapi from '../lib/db/api.js'
import {openApi} from '../lib/units/api/helpers/openapi.js'
import {encode} from '../lib/util/jwtutil.js'

const SECRET = 'only for this test'
const AYSE = {email: 'ayse@example.com', name: 'Ay\u015fe', group: 'group-ayse'}

/** The API with its real description, for somebody who may use no device. */
const api = async t => {
    const lines = []
    const note = level => (text, ...values) => lines.push(`${level} ${values.reduce((line, value) => line.replace('%s', () => value), text)}`)
    t.mock.method(dbapi, 'touchAccessToken', async() => {})
    t.mock.method(dbapi, 'loadUser', async() => ({...AYSE, groups: {subscribed: []}}))
    t.mock.method(dbapi, 'loadDevice', async() => null)

    const app = express()
    app.use(express.json(), (req, res, next) => {
        req.options = {secret: SECRET}
        next()
    })
    await openApi(app, {warn: note('warn'), error: note('error')})

    const server = http.createServer(app).listen(0, '127.0.0.1')
    // One connection for all requests, as long as the server leaves it open.
    const agent = new http.Agent({keepAlive: true, maxSockets: 1})
    let connections = 0
    server.on('connection', () => connections++)
    t.after(() => {
        agent.destroy()
        server.close()
    })
    await once(server, 'listening')
    const token = encode({payload: AYSE, secret: SECRET, header: {exp: Date.now() + 60000}})

    const send = async(method, path, body) => {
        const request = http.request({
            agent,
            method,
            port: server.address().port,
            path: `/api/v1${path}`,
            headers: {authorization: `Bearer ${token}`, 'content-type': 'application/json'}
        }).end(typeof body === 'string' ? body : JSON.stringify(body))
        const [response] = await once(request, 'response')
        return [response.statusCode, JSON.parse(Buffer.concat(await response.toArray()).toString())]
    }
    return {send, lines, connections: () => connections}
}

test('a booking may last parts of a minute, like the rest of one after a restart', async t => {
    const {send} = await api(t)
    const book = async duration => (await send('POST', '/devices/pixel/book', {duration}))[0]

    // Past the check there is only no such device.
    assert.deepEqual([await book(60), await book(59.75), await book(1), await book(1440)], [404, 404, 404, 404])
    assert.deepEqual([await book(0.5), await book(1441), await book('60'), await book()], [400, 400, 400, 400])
})

test('a refused request is answered and noted, and the connection goes on', async t => {
    const {send, lines, connections} = await api(t)

    const [status, [problem]] = await send('POST', '/devices/pixel/book', {duration: 0})
    assert.deepEqual([status, problem.path, problem.message], [400, 'duration', 'must be >= 1'])
    assert.equal(lines.length, 1)
    assert.match(lines[0], /^warn POST \/api\/v1\/devices\/pixel\/book ended with 400: \[\{"path":"duration"/)

    await send('POST', '/devices/pixel/book', {duration: 0})
    await send('POST', '/devices/pixel/book', {duration: 5})
    assert.equal(connections(), 1)
    assert.equal(lines.length, 2)
})

test('a body that is too long or no JSON is refused with the reason', async t => {
    const {send, lines} = await api(t)

    const [status, {message}] = await send('PUT', '/builds/nightly/scenarios', {scenarios: [{name: 'x'.repeat(200 * 1024), status: 'passed'}]})
    assert.deepEqual([status, message], [413, 'request entity too large'])
    assert.match(lines[0], /^warn PUT \/api\/v1\/builds\/nightly\/scenarios ended with 413: PayloadTooLargeError/)

    const [refused, answer] = await send('PUT', '/builds/nightly/scenarios', '{"scenarios": [')
    assert.deepEqual([refused, /JSON/.test(answer.message)], [400, true])
})
