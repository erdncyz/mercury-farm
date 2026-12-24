import assert from 'node:assert/strict'
import {once} from 'node:events'
import http from 'node:http'
import test from 'node:test'
import express from 'express'
import {auth} from '../lib/units/api/auth.js'

test('a program without a login is refused, and a browser is sent to the login page', async t => {
    const app = express()
    app.use(auth({secret: 'test-secret'}))
    app.get('/api/v1/devices', (req, res) => res.json({devices: []}))
    app.get('/api/v1/swagger.json', (req, res) => res.json({openapi: '3.0.0'}))
    const server = http.createServer(app).listen(0, '127.0.0.1')
    t.after(() => server.close())
    await once(server, 'listening')
    const get = (path, headers) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {headers, redirect: 'manual'})

    for (const accept of ['*/*', 'application/json', 'application/json, text/plain, */*']) {
        const response = await get('/api/v1/devices', {accept})
        assert.equal(response.status, 401, accept)
        assert.deepEqual(await response.json(), {message: 'Requires Authentication'})
    }
    const page = await get('/api/v1/devices', {accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'})
    assert.deepEqual([page.status, page.headers.get('location')], [302, '/'])

    assert.equal((await get('/api/v1/devices', {authorization: 'Bearer'})).status, 401)
    // The description of the API is open to everyone.
    assert.equal((await get('/api/v1/swagger.json', {accept: '*/*'})).status, 200)
})
