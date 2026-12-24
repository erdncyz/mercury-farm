import assert from 'node:assert/strict'
import {once} from 'node:events'
import http from 'node:http'
import test from 'node:test'
import {WebSocket, WebSocketServer} from 'ws'
import poorxy from '../lib/units/poorxy/index.js'
import {freePort} from './fakes/ports.js'

/** The proxy of "mercury local" in front of units that only answer with their own name. Returns its address. */
const startProxy = async t => {
    const servers = []
    const createServer = http.createServer.bind(http)
    t.mock.method(http, 'createServer', (...args) => {
        servers.push(createServer(...args))
        return servers.at(-1)
    })
    t.after(() => servers.forEach(server => {
        server.close()
        server.closeAllConnections()
    }))
    const addressOf = async server => {
        await (server.listening || once(server, 'listening'))
        return `http://127.0.0.1:${server.address().port}/`
    }
    const unit = name => addressOf(http.createServer((request, response) => response.end(`${name} ${request.url}`)).listen(0, '127.0.0.1'))
    const websocket = http.createServer().listen(0, '127.0.0.1')
    new WebSocketServer({server: websocket}).on('connection', (socket, request) => socket.send(`websocket ${request.url}`))
    poorxy({
        port: await freePort(),
        appUrl: await unit('app'),
        authUrl: await unit('auth'),
        apiUrl: await unit('api'),
        storageUrl: await unit('storage'),
        storagePluginImageUrl: await unit('image'),
        storagePluginApkUrl: await unit('apk'),
        websocketUrl: await addressOf(websocket)
    })
    return addressOf(servers.at(-1))
}

test('the proxy of "mercury local" takes every path to its unit', async t => {
    const proxy = await startProxy(t)
    for (const [path, unit] of Object.entries({
        '/': 'app',
        '/app/api/v1/state.js': 'app',
        '/auth': 'app',
        '/auth/mock/': 'auth',
        '/auth/api/v1/mock': 'auth',
        '/static/auth/mock/index.js': 'auth',
        '/api/v1/devices?fields=serial': 'api',
        '/s/image/1/a.png?crop=100x': 'image',
        '/s/apk/1/a.apk/manifest': 'apk',
        '/s/blob/1/a.txt': 'storage',
        '/s/upload/image': 'storage'
    })) {
        const response = await fetch(new URL(path, proxy))
        assert.equal(await response.text(), `${unit} ${path}`)
    }
})

test('the proxy of "mercury local" passes on the live connection of the page', async t => {
    const socket = new WebSocket(new URL('/socket.io/?EIO=4', (await startProxy(t)).replace('http', 'ws')))
    const [message] = await once(socket, 'message')
    assert.equal(message.toString(), 'websocket /socket.io/?EIO=4')
    socket.close()
})
