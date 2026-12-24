import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import http from 'node:http'
import {once} from 'node:events'
import test from 'node:test'
import express from 'express'
import startApp from '../lib/units/app/index.js'
import noStore from '../lib/util/no-store.js'
import {freePort} from './fakes/ports.js'

async function useServer(t, server) {
    t.after(() => new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve())
    }))
    if (!server.listening) {
        await once(server, 'listening')
    }
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    return `http://127.0.0.1:${address.port}`
}

test('runtime API responses are not stored while static caches and cookies are preserved', async(t) => {
    const app = express()
    app.use(['/api/v1', '/app/api/v1'], noStore)
    app.get('/api/v1/devices', (req, res) => res.json({devices: [], cookie: req.headers.cookie}))
    app.get('/app/api/v1/auth_url', (_req, res) => res.json({authUrl: '/auth/mock'}))
    app.get('/api/v1/unauthorized', (_req, res) => res.status(401).json({message: 'Unauthorized'}))
    app.get('/api/v1/error', (_req, res) => res.status(500).json({message: 'Failed'}))
    app.get('/assets/app.js', (_req, res) => {
        res.setHeader('Cache-Control', 'public, max-age=3600')
        res.type('application/javascript').send('window.loaded = true')
    })
    const server = http.createServer(app).listen(0, '127.0.0.1')
    const baseUrl = await useServer(t, server)

    for (const [path, status] of [
        ['/api/v1/devices', 200],
        ['/app/api/v1/auth_url', 200],
        ['/api/v1/unauthorized', 401],
        ['/api/v1/missing', 404],
        ['/api/v1/error', 500]
    ]) {
        await t.test(`${path} sends no-store, including error responses`, async() => {
            const response = await fetch(`${baseUrl}${path}`)
            assert.equal(response.status, status)
            assert.equal(response.headers.get('cache-control'), 'no-store')
            assert.equal(response.headers.get('clear-site-data'), null)
            await response.text()
        })
    }

    await t.test('preserves the incoming session cookie', async() => {
        const response = await fetch(`${baseUrl}/api/v1/devices`, {headers: {Cookie: 'session=existing'}})
        assert.equal((await response.json()).cookie, 'session=existing')
        assert.equal(response.headers.get('set-cookie'), null)
    })

    await t.test('does not override static asset caching', async() => {
        const response = await fetch(`${baseUrl}/assets/app.js`)
        assert.equal(response.status, 200)
        assert.equal(response.headers.get('cache-control'), 'public, max-age=3600')
        await response.text()
    })
})

test('the app unit serves metadata and admin pages without caching', async(t) => {
    const createServer = http.createServer.bind(http)
    let server
    t.mock.method(http, 'createServer', (...args) => {
        server = createServer(...args)
        return server
    })

    await startApp({port: await freePort(), authUrl: '/auth/mock'})
    assert.ok(server)
    const baseUrl = await useServer(t, server)

    for (const path of ['/app/api/v1/auth_url', '/app/api/v1/dummy']) {
        const response = await fetch(`${baseUrl}${path}`)
        assert.equal(response.status, 200)
        assert.equal(response.headers.get('cache-control'), 'no-store')
        await response.text()
    }

    await t.test('direct admin links serve the UI entry point', {
        skip: !existsSync(new URL('../ui/dist/index.html', import.meta.url)) && 'Requires a built UI'
    }, async() => {
        const index = await fetch(baseUrl)
        assert.equal(index.status, 200)
        const html = await index.text()
        for (const path of ['/log', '/log/', '/usage', '/usage/']) {
            const response = await fetch(baseUrl + path, {redirect: 'manual'})
            assert.equal(response.status, 200)
            assert.match(response.headers.get('cache-control'), /no-store/)
            assert.equal(await response.text(), html)
        }
        const browser = {accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'}
        const open = (path, headers) => fetch(baseUrl + path, {headers, redirect: 'manual'})
        for (const path of ['/devices', '/control/phone-1/logs?mode=watch']) {
            const response = await open(path, browser)
            assert.deepEqual([response.status, response.headers.get('location')], [302, `/#${path}`])
        }
        assert.equal((await open('//example.com/x', browser)).headers.get('location'), '/#//example.com/x')
        assert.equal((await open('/missing.png', {accept: 'image/png,*/*'})).status, 404)
    })
})
