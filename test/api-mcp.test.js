import assert from 'node:assert/strict'
import http from 'node:http'
import {once} from 'node:events'
import test from 'node:test'
import express from 'express'
import {Client, StreamableHTTPClientTransport} from '@modelcontextprotocol/client'
import {appiumConnection, createMcpRouter} from '../lib/units/api/mcp.js'

// What a client asks for: the newest protocol, or an older one that starts with a handshake.
const PROTOCOLS = {
    '2026-07-28': {versionNegotiation: {mode: {pin: '2026-07-28'}}},
    '2025-11-25': {},
    '2025-06-18': {supportedProtocolVersions: ['2025-06-18']}
}

async function listen(t, app) {
    const server = http.createServer(app).listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => new Promise(resolve => server.close(() => resolve())))
    return `http://127.0.0.1:${server.address().port}`
}

async function startFarm(t, {privilege = 'user'} = {}) {
    const calls = []
    const upstream = express()
    upstream.use(express.json())
    upstream.use((req, res, next) => {
        calls.push({method: req.method, path: req.path, query: {...req.query}, body: req.body, auth: req.headers.authorization})
        next()
    })
    upstream.get('/api/v1/devices', (req, res) => res.json({devices: [
        {serial: 'A1', platform: 'Android', version: '14', model: 'Pixel 8', present: true, ready: true, owner: null},
        {serial: 'A2', platform: 'Android', version: '13', model: 'Galaxy', present: true, ready: true,
            owner: {email: 'other@x'}, using: false},
        {serial: 'I1', platform: 'iOS', version: '17.4', model: 'iPhone', present: false, ready: false, owner: null}
    ]}))
    upstream.get('/api/v1/autotests', (req, res) => res.status(403).json({success: false, description: 'quota reached'}))
    upstream.post('/api/v1/autotests/useDevice', (req, res) =>
        res.json({success: true, platform: req.body.serial === 'A1' ? 'Android' : undefined, remoteConnectUrl: req.body.serial === 'A1' ? 'farm:12010' : 'farm:18200'}))
    upstream.get('/api/v1/devices/:serial', (req, res) =>
        res.json({device: {serial: req.params.serial, platform: req.params.serial === 'A1' ? 'Android' : 'iOS'}}))

    const upstreamUrl = await listen(t, upstream)
    const app = express()
    app.use(express.json())
    app.use('/api/v1/mcp', createMcpRouter({
        apiBaseUrl: `${upstreamUrl}/api/v1`,
        authenticate: async(req) => {
            if (req.headers.authorization !== 'Bearer good') {
                throw {status: 401, message: 'Unknown token'}
            }
            return {email: 'me@x', privilege}
        }
    }))
    return {mcpUrl: `${await listen(t, app)}/api/v1/mcp`, calls}
}

async function connect(t, mcpUrl, protocol) {
    const client = new Client({name: 'test', version: '1.0.0'}, PROTOCOLS[protocol])
    await client.connect(new StreamableHTTPClientTransport(new URL(mcpUrl), {
        requestInit: {headers: {Authorization: 'Bearer good'}}
    }))
    t.after(() => client.close())
    assert.equal(client.getNegotiatedProtocolVersion(), protocol)
    return client
}

test('rejects requests without a valid Bearer token', async(t) => {
    const {mcpUrl} = await startFarm(t)
    const missing = await fetch(mcpUrl, {method: 'POST', headers: {'content-type': 'application/json'}, body: '{}'})
    assert.equal(missing.status, 401)
    assert.match(missing.headers.get('www-authenticate'), /^Bearer/)

    const invalid = await fetch(mcpUrl, {
        method: 'POST',
        headers: {'content-type': 'application/json', authorization: 'Bearer bad'},
        body: '{}'
    })
    assert.equal(invalid.status, 401)
})

for (const protocol of Object.keys(PROTOCOLS)) {
    test(`${protocol}: admin-only tools are exposed only to admins`, async(t) => {
        const user = await connect(t, (await startFarm(t)).mcpUrl, protocol)
        const userTools = (await user.listTools()).tools.map(tool => tool.name)
        assert.ok(userTools.includes('list_devices'))
        assert.ok(!userTools.includes('get_usage'))

        const admin = await connect(t, (await startFarm(t, {privilege: 'admin'})).mcpUrl, protocol)
        assert.ok((await admin.listTools()).tools.some(tool => tool.name === 'get_usage'))
    })

    test(`${protocol}: list_devices summarizes state and filters with the caller token`, async(t) => {
        const {mcpUrl, calls} = await startFarm(t)
        const client = await connect(t, mcpUrl, protocol)

        const all = JSON.parse((await client.callTool({name: 'list_devices', arguments: {}})).content[0].text)
        assert.deepEqual(all.devices.map(d => [d.serial, d.state]), [['A1', 'available'], ['A2', 'in_use'], ['I1', 'offline']])

        const filtered = await client.callTool({name: 'list_devices', arguments: {platform: 'android', state: 'available'}})
        assert.deepEqual(JSON.parse(filtered.content[0].text).devices.map(d => d.serial), ['A1'])
        assert.equal(calls.at(-1).auth, 'Bearer good')
    })

    test(`${protocol}: reserve_devices maps arguments to the REST API and surfaces API errors`, async(t) => {
        const {mcpUrl, calls} = await startFarm(t)
        const client = await connect(t, mcpUrl, protocol)

        const result = await client.callTool({name: 'reserve_devices', arguments: {
            run: 'smoke', serials: ['A1', 'A2'], amount: 5, platform: 'android'
        }})
        assert.equal(result.isError, true)
        assert.match(result.content[0].text, /\(403\).*quota reached/)
        assert.deepEqual(calls.at(-1).query, {run: 'smoke', timeout: '1800', serials: 'A1,A2', type: 'android'})
    })

    test(`${protocol}: connect_device returns Appium capabilities for appium-mcp`, async(t) => {
        const {mcpUrl, calls} = await startFarm(t)
        const client = await connect(t, mcpUrl, protocol)
        const connectTo = async serial =>
            JSON.parse((await client.callTool({name: 'connect_device', arguments: {serial}})).content[0].text).appium

        const android = await connectTo('A1')
        assert.equal(android.platform, 'android')
        assert.deepEqual(calls.map(call => call.path), ['/api/v1/autotests/useDevice'])
        assert.deepEqual(android.setup, ['adb connect farm:12010', 'adb -s farm:12010 get-state',
            'adb -s farm:12010 shell echo mercury-ready'])
        assert.deepEqual(android.session, {
            action: 'create', platform: 'android', capabilities: JSON.stringify(android.capabilities)
        })
        assert.equal(android.capabilities['appium:udid'], 'farm:12010')

        const ios = await connectTo('I1')
        assert.equal(ios.platform, 'ios')
        assert.equal(ios.statusUrl, 'http://farm:18200/status')
        assert.deepEqual(JSON.parse(ios.session.capabilities), ios.capabilities)
        assert.equal(ios.capabilities['appium:webDriverAgentUrl'], 'http://farm:18200')
        assert.equal(ios.capabilities['appium:useNewWDA'], false)
        assert.equal(ios.capabilities['appium:udid'], 'I1')
    })
}

test('a client that finds out the protocol by itself gets the newest one', async(t) => {
    const client = new Client({name: 'test', version: '1.0.0'}, {versionNegotiation: {mode: 'auto'}})
    await client.connect(new StreamableHTTPClientTransport(new URL((await startFarm(t)).mcpUrl), {
        requestInit: {headers: {Authorization: 'Bearer good'}}
    }))
    t.after(() => client.close())
    assert.equal(client.getNegotiatedProtocolVersion(), '2026-07-28')
    assert.equal(client.getServerVersion().name, 'mercury-device-farm')
    assert.deepEqual(client.getServerCapabilities(), {tools: {listChanged: false}})
})

test('a plain HTTP request gets one JSON answer', async(t) => {
    const {mcpUrl} = await startFarm(t)
    const answer = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
            authorization: 'Bearer good',
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream'
        },
        body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
    })
    assert.equal(answer.status, 200)
    assert.match(answer.headers.get('content-type'), /^application\/json/)
    const {result: {tools}} = await answer.json()
    assert.deepEqual(tools.find(({name}) => name === 'get_device').inputSchema.required, ['serial'])

    const listening = await fetch(mcpUrl, {headers: {authorization: 'Bearer good', accept: 'text/event-stream'}})
    assert.deepEqual([listening.status, listening.headers.get('allow')], [405, 'POST'])
})

test('an Apple TV is automated as tvOS through its running WebDriverAgent', () => {
    const {platform, capabilities} = appiumConnection('tvOS', 'farm:18200', 'TV-1')
    assert.equal(platform, 'ios')
    assert.equal(capabilities.platformName, 'tvOS')
    assert.equal(capabilities['appium:automationName'], 'XCUITest')
    assert.equal(capabilities['appium:webDriverAgentUrl'], 'http://farm:18200')
    assert.equal(appiumConnection('iOS', 'farm:18200', 'I1').capabilities.platformName, 'iOS')
})

test('unavailable ADB endpoints do not generate Appium commands', () => {
    assert.throws(() => appiumConnection('Android', 'unavailable. Contact administrator'), /endpoint unavailable/)
})
