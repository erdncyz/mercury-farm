import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {on, once} from 'node:events'
import {get} from 'node:http'
import test from 'node:test'
import WebSocket from 'ws'
import {createLockTeller, wakeTaken} from '../lib/units/ios-device/plugins/screen/lock-teller.js'
import {decode, decodeUntrusted, encode} from '../lib/util/jwtutil.js'

const secret = 'only for this test'
const token = encode({payload: {email: 'owner@example.com', name: 'Owner'}, secret})
const SERVERS = {
    Android: 'device/plugins/screen/stream.js',
    iOS: 'ios-device/plugins/screen/stream.js',
    'iOS through WebDriverAgent': 'ios-device/plugins/screen/wda-stream.js',
    VNC: 'vnc-device/plugins/screen/stream.js',
    'LG and Roku': 'tv-device/plugins/screen.js'
}

/** What a viewer with this token is told first, and the code its connection is closed with, if it is. */
const view = async(port, viewerToken) => {
    const viewer = new WebSocket(`ws://127.0.0.1:${port}`, [`access_token.${viewerToken}`])
    const closed = once(viewer, 'close').then(([code]) => code)
    const [data] = await once(viewer, 'message')
    const {type} = JSON.parse(data)
    if (type === 'auth_success') {
        viewer.close(1000)
    }
    return `${type} ${await closed}`
}

/** Opens the connection by hand, because no WebSocket client sends a packet like this one. */
const sendBrokenPacket = async(port, protocol) => {
    const request = get({
        port,
        host: '127.0.0.1',
        headers: {
            Connection: 'Upgrade',
            Upgrade: 'websocket',
            'Sec-WebSocket-Version': 13,
            'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
            ...protocol
        }
    })
    const [, socket] = await once(request, 'upgrade')
    // Some servers end the connection at once, which is an error on this side.
    socket.on('error', () => {})
    const closed = new Promise(resolve => socket.on('close', resolve))
    socket.end(Buffer.from([0xff, 0x80, 0, 0, 0, 0]))
    socket.resume()
    await closed
}

/** Runs the check with the screen server of every kind of device; its process must not end meanwhile. */
const withEveryServer = (t, check) => Promise.all(Object.entries(SERVERS).map(([name, plugin]) => t.test(name, async t => {
    const server = fork(new URL('./fakes/screen-server.js', import.meta.url), [plugin, secret], {silent: true})
    t.after(() => server.kill())
    let output = ''
    server.stdout.resume()
    server.stderr.on('data', data => { output += data })
    const ended = once(server, 'exit').then(() => assert.fail(`The process has ended: ${output}`))
    // Whether the server is connected to the device itself, each time that this changes.
    const connections = []
    const port = await Promise.race([ended, new Promise(resolve => server.on('message', message => {
        if (message.port) {
            resolve(message.port)
        }
        else {
            connections.push(message.device)
        }
    }))])
    await Promise.race([ended, check({name, server, port, connections})])
})))

test('one bad connection does not end the screen of a device', {concurrency: true}, t =>
    withEveryServer(t, async({name, port, connections}) => {
        const noJson = Buffer.from('no json').toString('base64url')
        for (const bad of ['garbage', 'a.b.c', `${noJson}.${noJson}.`, `${token}x`]) {
            assert.equal(await view(port, bad), 'auth_error 1008', bad)
        }
        await sendBrokenPacket(port)
        await sendBrokenPacket(port, {'Sec-WebSocket-Protocol': `access_token.${token}`})
        assert.equal(await view(port, token), 'auth_success 1000')
        const made = connections.filter(Boolean)
        assert.equal(made.length, name === 'VNC' ? 1 : 0, 'only the viewer who got in is connected to the device')
    }))

test('nobody goes on watching a device after its session, which may be somebody else\'s next', {concurrency: true}, t =>
    withEveryServer(t, async({name, server, port, connections}) => {
        const viewers = await Promise.all([1, 2].map(async() => {
            const viewer = new WebSocket(`ws://127.0.0.1:${port}`, [`access_token.${token}`])
            const [data] = await once(viewer, 'message')
            assert.equal(JSON.parse(data).type, 'auth_success')
            return viewer
        }))
        const closed = viewers.map(viewer => once(viewer, 'close'))
        server.send('leave')
        for (const [code, reason] of await Promise.all(closed)) {
            assert.deepEqual([code, String(reason)], [1000, 'Device released'])
        }
        while (name === 'VNC' && connections.length < 4) {
            await once(server, 'message')
        }
        assert.deepEqual(connections, name === 'VNC' ? [true, true, false, false] : [])
    }))

test('the page of a locked iPhone hears of it, because its picture is black', {concurrency: true}, t =>
    Promise.all(['iOS', 'iOS through WebDriverAgent'].map(name => t.test(name, async t => {
        const server = fork(new URL('./fakes/screen-server.js', import.meta.url), [SERVERS[name], secret, 'locked'], {silent: true})
        t.after(() => server.kill())
        const [{port}] = await once(server, 'message')
        const viewer = new WebSocket(`ws://127.0.0.1:${port}`, [`access_token.${token}`])
        const told = []
        for await (const [data] of on(viewer, 'message', {signal: AbortSignal.timeout(5000)})) {
            told.push(JSON.parse(data))
            if (told.at(-1).type === 'locked') {
                break
            }
        }
        viewer.close(1000)
        assert.deepEqual(told.at(-1), {type: 'locked', locked: true})
    }))))

test('a phone is not called locked while it is woken for whoever has taken it', async() => {
    const options = {}
    const told = []
    const tellLock = createLockTeller({send: message => told.push(JSON.parse(message).locked)}, options)
    const look = locked => {
        tellLock(locked)
        return told.splice(0)
    }
    const wake = async fails => {
        const {promise, resolve, reject} = Promise.withResolvers()
        const waking = wakeTaken(options, () => promise)
        assert.deepEqual(look(true), [])
        assert.deepEqual(look(true), [])
        if (fails) {
            reject(new Error('no answer'))
            await assert.rejects(waking, /no answer/)
        }
        else {
            resolve()
            await waking
        }
    }
    await wake()
    assert.deepEqual(look(false), [])
    assert.deepEqual(look(true), [true], 'the user has locked it')
    assert.deepEqual(look(true), [])
    assert.deepEqual(look(false), [false])
    await wake(true)
    assert.deepEqual(look(true), [true], 'it did not wake')
})

test('text that is no token is refused, but the API still recognises an access token by the error', () => {
    assert.equal(decodeUntrusted('0123456789abcdef', secret), null)
    assert.equal(decodeUntrusted('', secret), null)
    assert.equal(decodeUntrusted(token, 'another secret'), null)
    assert.equal(decodeUntrusted(token, secret).email, 'owner@example.com')
    assert.throws(() => decode('0123456789abcdef', secret))
})
