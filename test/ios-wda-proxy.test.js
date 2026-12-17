import assert from 'node:assert/strict'
import {EventEmitter, once} from 'node:events'
import http from 'node:http'
import test from 'node:test'
import connect, {createWdaProxy} from '../lib/units/ios-device/plugins/wda/connect.js'

async function listen(t, server, host = '127.0.0.1') {
    server.listen(0, host)
    await once(server, 'listening')
    t.after(() => {
        server.close()
        server.closeAllConnections()
    })
    return server.address().port
}

const url = port => `http://127.0.0.1:${port}`
const ready = JSON.stringify({value: {ready: true}})

test('WDA proxy returns bounded errors, keeps the lease alive and handles the next command', async(t) => {
    let activity = 0
    const wda = await listen(t, http.createServer((req, res) => {
        if (req.url === '/reset') return req.socket.destroy()
        if (req.url === '/hang') return
        res.end(ready)
    }))
    const proxy = await listen(t, createWdaProxy(url(wda), () => activity++, 100))
    for (const [path, status] of [['reset', 502], ['hang', 504], ['status', 200]]) {
        const response = await fetch(url(proxy) + '/' + path, {signal: AbortSignal.timeout(3000)})
        assert.equal(response.status, status)
        const {value} = await response.json()
        assert.ok(value.ready || value.error)
    }
    assert.equal(activity, 3)
})

test('iOS startup checks WDA readiness and port binding, then closes on release', async(t) => {
    let available = false
    const wda = await listen(t, http.createServer((req, res) => {
        assert.equal(req.url, '/status')
        res.end(available ? ready : JSON.stringify({value: {ready: false}}))
    }))
    const busy = http.createServer()
    const port = await listen(t, busy, '::')
    const group = Object.assign(new EventEmitter(), {keepalive() {}})
    const connector = {
        init({handlers}) { this.handlers = handlers },
        stop() { return this.handlers.stop() }
    }
    const init = await connect.invoke({serial: 'ios', connectPort: port}, {baseUrl: url(wda)},
        () => url(port), connector, group)
    init()
    t.after(() => connector.stop())
    await assert.rejects(connector.handlers.start(), /not ready/)
    available = true
    await assert.rejects(connector.handlers.start(), {code: 'EADDRINUSE'})
    await new Promise(resolve => busy.close(resolve))
    assert.equal(await connector.handlers.start(), url(port))
    assert.equal(await (await fetch(url(port) + '/status')).text(), ready)
    group.emit('leave')
    await assert.rejects(fetch(url(port) + '/status'))
})
