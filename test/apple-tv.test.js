import assert from 'node:assert/strict'
import {EventEmitter, once} from 'node:events'
import {writeFile} from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import {delimiter, join} from 'node:path'
import test from 'node:test'
import {WebSocket} from 'ws'
import {
    describeDevice, listDevices, parseAppleTvs, tvHosts, watchAppleTvs
} from '../lib/units/ios-device/plugins/util/apple-tv.js'
import {TvRemote} from '../lib/units/ios-device/plugins/wda/tv-remote.js'
import rebootPlugin from '../lib/units/ios-device/plugins/reboot.js'
import {openNetworkPort} from '../lib/units/ios-provider/redirect-ports.js'
import logger from '../lib/util/logger.js'
import {freePort} from './fakes/ports.js'
import {useFakeXcrun} from './fakes/simulator.js'

const TV = '00008110-000A1C2E3F45801E'
const quietLog = () => {
    const warnings = []
    const line = (message, ...args) => args.reduce((text, arg) => text.replace('%s', arg), message)
    return {warnings, warn: (...args) => warnings.push(line(...args)), info() {}, error: (...args) => warnings.push(line(...args))}
}

// The three dictionaries every Xcode before 27 prints.
const oldLayout = ({udid = TV, name = 'Living Room', platform = 'tvOS', pairingState = 'paired', tunnelState = 'disconnected',
    reality = 'physical', hostname = 'Living-Room', tunnelIPAddress} = {}) => ({
    identifier: '7C5C4F32-0F0B-4B52-9D0E-0C6C6C3F9A11',
    hardwareProperties: {udid, platform, reality, marketingName: 'Apple TV 4K (3rd generation)', productType: 'AppleTV14,1',
        cpuType: {name: 'arm64e'}},
    deviceProperties: {name, osVersionNumber: '27.3'},
    connectionProperties: {pairingState, tunnelState, tunnelIPAddress, potentialHostnames: [
        `${hostname}.coredevice.local`, '7C5C4F32-0F0B-4B52-9D0E-0C6C6C3F9A11.coredevice.local', `${udid}.coredevice.local`
    ]}
})

// What stays once Apple removes them.
const newLayout = ({state = 'disconnected'} = {}) => ({
    identifier: '7C5C4F32-0F0B-4B52-9D0E-0C6C6C3F9A11',
    properties: {
        hardware: {udid: TV, osPlatform: 'tvOS', fidelity: 'physical', marketingName: 'Apple TV 4K (3rd generation)',
            productType: 'AppleTV14,1'},
        software: {osVersionNumber: {stringValue: '27.3'}},
        state: {name: 'Living Room'},
        connection: {pairingState: 'paired', state, tunnelIPAddress: 'fd5c:1::1'}
    }
})

test('reads an Apple TV from both devicectl layouts', async() => {
    const expected = {udid: TV, name: 'Living Room', platform: 'tvOS', osVersion: '27.3', productType: 'AppleTV14,1',
        marketingName: 'Apple TV 4K (3rd generation)', simulated: false, paired: true, available: true}
    for (const device of [oldLayout(), newLayout()]) {
        const described = describeDevice(device)
        for (const [key, value] of Object.entries(expected)) {
            assert.equal(described[key], value, key)
        }
    }
    assert.equal(describeDevice(oldLayout({tunnelState: 'unavailable'})).available, false)
    assert.equal(describeDevice(newLayout({state: 'unavailable'})).available, false)
    assert.equal(describeDevice({}).available, false)

    const calls = []
    const devices = await listDevices(async(command, args) => {
        calls.push([command, ...args].join(' '))
        return {stdout: JSON.stringify({result: {devices: [oldLayout()]}})}
    })
    assert.equal(devices[0].udid, TV)
    assert.deepEqual(calls, ['xcrun devicectl list devices --json-output - --quiet'])
})

test('an address that may lead to another device is never used', () => {
    const tv = describeDevice(oldLayout({tunnelIPAddress: 'fd5c:1::1'}))
    assert.deepEqual(tvHosts(tv, [tv]), ['fd5c:1::1', 'living-room.local'])

    const twin = describeDevice(oldLayout({udid: '00008110-000B1C2E3F45801E'}))
    assert.deepEqual(tvHosts(tv, [tv, twin]), ['fd5c:1::1'])
    assert.deepEqual(tvHosts(twin, [tv, twin]), [])
})

test('Apple TVs are chosen by name, UDID or all, whatever the case and quotes', () => {
    const tv = {udid: TV, name: 'Erdinç’in Apple TV’si'}
    assert.equal(parseAppleTvs('').enabled, false)
    assert.equal(parseAppleTvs(undefined).matches(tv), false)
    assert.equal(parseAppleTvs('Office, erdinç\'in apple tv\'si').matches(tv), true)
    assert.equal(parseAppleTvs(TV.toLowerCase()).matches(tv), true)
    assert.equal(parseAppleTvs('Office').matches(tv), false)
    assert.equal(parseAppleTvs('ALL').matches(tv), true)
})

test('follows chosen TVs: ignores other devices, survives short absences and failed checks', async t => {
    const log = quietLog()
    const other = oldLayout({udid: 'OTHER', name: 'Private TV', hostname: 'Private-TV'})
    const checks = [
        [oldLayout(), other, oldLayout({udid: 'PHONE', platform: 'iOS', hostname: 'Phone'}),
            oldLayout({udid: 'SIM', reality: 'simulated', hostname: 'Simulator'})],
        [oldLayout({tunnelState: 'unavailable'})],
        new Error('devicectl is busy'),
        new Error('devicectl is busy'),
        [oldLayout({tunnelIPAddress: 'fd5c:1::1', tunnelState: 'connected'})],
        [], [], [],
        [oldLayout()]
    ]
    const events = []
    let finish
    const finished = new Promise(resolve => {
        finish = resolve
    })
    let hosts
    const watcher = watchAppleTvs({
        appleTvs: parseAppleTvs('living room'),
        log,
        intervalMs: 1,
        list: async() => {
            const next = checks.shift()
            events.push('check')
            if (!next) {
                finish()
                return []
            }
            if (next instanceof Error) {
                throw next
            }
            return next.map(describeDevice)
        },
        onAttach: tv => {
            hosts = tv.hosts
            events.push(`${tv.udid} at ${tv.hosts().join(' or ')}`)
        },
        onDetach: udid => events.push(`${udid} gone`)
    })
    t.after(() => watcher.stop())
    await finished
    watcher.stop()

    assert.deepEqual(events, [
        'check', `${TV} at living-room.local`,
        'check', 'check', 'check',
        'check', `${TV} at fd5c:1::1 or living-room.local`,
        'check', 'check', 'check', `${TV} gone`,
        'check', `${TV} at living-room.local`,
        'check'
    ])
    assert.deepEqual(hosts(), ['living-room.local'])
    assert.equal(log.warnings.filter(line => line.includes('devicectl is busy')).length, 1)
})

test('says once why a chosen TV is not used', async t => {
    const log = quietLog()
    let checks = 0
    let done
    const checked = new Promise(resolve => {
        done = resolve
    })
    const attached = []
    const watcher = watchAppleTvs({
        appleTvs: parseAppleTvs('Living Room, Bedroom, Kitchen, Garage'),
        log,
        intervalMs: 1,
        list: async() => {
            if (++checks === 4) {
                done()
            }
            return [
                oldLayout(),
                oldLayout({udid: 'B', name: 'Bedroom', hostname: 'Bedroom', pairingState: 'unpaired'}),
                oldLayout({udid: 'K', name: 'Kitchen', hostname: 'Kitchen', tunnelState: 'unavailable'})
            ].map(describeDevice)
        },
        onAttach: ({name}) => attached.push(name),
        onDetach() {}
    })
    t.after(() => watcher.stop())
    await checked
    watcher.stop()

    assert.deepEqual(log.warnings.map(line => line.split(/[;,]/)[0]), [
        'This Mac knows no Apple TV called "garage"',
        'Apple TV "Bedroom" is not paired with this Mac',
        'Apple TV "Kitchen" does not answer'
    ])
    // The others do not keep the working one away.
    assert.ok(attached.length >= 3 && attached.every(name => name === 'Living Room'))
})

const listen = async(t, handler, host = '127.0.0.1') => {
    const server = net.createServer(handler)
    server.listen(0, host)
    await once(server, 'listening')
    t.after(() => server.close())
    return server.address().port
}
// Answers every connection with the same word until it is stopped.
const speaker = async(t, word, port = 0, host = '127.0.0.1') => {
    const speaking = {connections: 0, port: 0, stop: () => new Promise(resolve => {
        server.close(resolve)
        sockets.forEach(socket => socket.destroy())
    })}
    const sockets = new Set()
    const server = net.createServer(socket => {
        speaking.connections += 1
        sockets.add(socket)
        socket.on('error', () => {}).resume().end(word)
    }).listen(port, host)
    await once(server, 'listening')
    speaking.port = server.address().port
    t.after(() => speaking.stop())
    return speaking
}
const request = async(port, text = 'ping') => {
    const socket = net.connect(port, '127.0.0.1')
    const chunks = []
    socket.on('data', chunk => chunks.push(chunk))
    socket.on('error', () => {})
    socket.write(text)
    await once(socket, 'close')
    return Buffer.concat(chunks)
}

test('the network relay reaches the TV and delivers a long answer completely', async t => {
    const answer = Buffer.alloc(8 * 1024 * 1024, 'x')
    const tvPort = await listen(t, socket => socket.once('data', () => socket.end(answer)))
    const localPort = await freePort()
    const stop = await openNetworkPort(tvPort, localPort, TV, () => ['127.0.0.1'])
    t.after(stop)

    const socket = net.connect(localPort, '127.0.0.1')
    socket.write('screenshot')
    // A slow reader: the TV has closed its side long before everything is delivered.
    let received = 0
    for await (const chunk of socket) {
        received += chunk.length
        await new Promise(resolve => setTimeout(resolve, 1))
    }
    assert.equal(received, answer.length)
})

test('the network relay moves on from a dead address and stays with the one that works', async t => {
    const tvPort = await listen(t, socket => socket.end('tv'))
    const localPort = await freePort()
    const asked = []
    // 192.0.2.1 is reserved for documentation: nothing answers there.
    const hosts = ['192.0.2.1', '127.0.0.1']
    const stop = await openNetworkPort(tvPort, localPort, TV, () => {
        asked.push(Date.now())
        return hosts
    })
    t.after(stop)

    assert.equal(String(await request(localPort)), 'tv')
    const again = Date.now()
    assert.equal(String(await request(localPort)), 'tv')
    assert.ok(Date.now() - again < 500, 'the second connection went straight to the working address')
    assert.equal(asked.length, 2)
})

test('a refusal is final only from an address that has led to the TV before', async t => {
    // The same port on two addresses: the TV on one, another device of that name on the other.
    const tv = await speaker(t, 'tv')
    const other = await speaker(t, 'elsewhere', tv.port, '::1')
    const localPort = await freePort()
    const stop = await openNetworkPort(tv.port, localPort, TV, () => ['127.0.0.1', '::1'])
    t.after(stop)

    assert.equal(String(await request(localPort)), 'tv')
    await tv.stop()
    assert.equal(String(await request(localPort)), '')
    assert.equal(other.connections, 0)

    // An address that has not worked yet may be the wrong one, so the next is tried.
    const secondPort = await freePort()
    const stopSecond = await openNetworkPort(tv.port, secondPort, TV, () => ['127.0.0.1', '::1'])
    t.after(stopSecond)
    assert.equal(String(await request(secondPort)), 'elsewhere')
})

test('the network relay reports a lasting problem once', async t => {
    const lines = []
    const port = await freePort()
    logger.on('entry', entry => entry.priority === logger.Level.WARNING && entry.message.includes(port) && lines.push(entry.message))
    const localPort = await freePort()
    const stop = await openNetworkPort(port, localPort, TV, () => ['127.0.0.1'])
    t.after(stop)

    for (let i = 0; i < 3; i += 1) {
        await request(localPort)
    }
    assert.equal(lines.length, 1)

    const tv = await speaker(t, 'tv', port)
    assert.equal(String(await request(localPort)), 'tv')
    await tv.stop()
    await request(localPort)
    assert.equal(lines.length, 2)
})

test('stopping the network relay frees its port and closes open connections', async t => {
    const tvSockets = []
    const tvPort = await listen(t, socket => {
        socket.on('error', () => {})
        socket.resume()
        tvSockets.push(socket)
    })
    const localPort = await freePort()
    const stop = await openNetworkPort(tvPort, localPort, TV, () => ['127.0.0.1'])
    const client = net.connect(localPort, '127.0.0.1')
    client.on('error', () => {})
    client.write('hello')
    while (!tvSockets.length) {
        await new Promise(resolve => setTimeout(resolve, 5))
    }
    const closed = Promise.all([once(client, 'close'), once(tvSockets[0], 'close')])
    await stop()
    await closed

    const again = await openNetworkPort(tvPort, localPort, TV, () => ['127.0.0.1'])
    await assert.rejects(openNetworkPort(tvPort, localPort, TV, () => ['127.0.0.1']), {code: 'EADDRINUSE'})
    await again()
})

// Answers one request after the other when the test says so.
const makeRemote = ({typeDelayMs = 1} = {}) => {
    const log = quietLog()
    const sent = []
    const answers = []
    const remote = new TvRemote({
        log,
        typeDelayMs: () => typeDelayMs,
        send: (path, body) => new Promise((resolve, reject) => {
            const key = body.page && `${path} ${body.page}:${body.usage}`
            sent.push(key || body.name || body.bundleId || (body.using ? path : body.value.join('')))
            answers.push({resolve, reject})
        })
    })
    const answer = async(method = 'resolve') => {
        answers.shift()[method](new Error('no answer'))
        await new Promise(resolve => setImmediate(resolve))
    }
    const tick = () => new Promise(resolve => setImmediate(resolve))
    return {remote, log, sent, answer, tick}
}

test('remote buttons reach the TV one at a time and in order', async() => {
    const {remote, log, sent, answer, tick} = makeRemote()
    for (const key of ['dpad_up', 'dpad_center', 'back', 'home', 'media_play_pause', 'settings']) {
        remote.press(key).catch(() => {})
    }
    await tick()
    assert.deepEqual(sent, ['up'])
    await answer()
    await answer('reject')
    assert.deepEqual(sent, ['up', 'select', 'menu'])
    await answer()
    await answer()
    await answer()
    assert.deepEqual(sent, ['up', 'select', 'menu', 'home', 'playPause', 'com.apple.TVSettings'])

    await remote.press('volume_up')
    await remote.press('power')
    await remote.press('constructor')
    assert.equal(sent.length, 6)
    assert.deepEqual(log.warnings, ['volume_up', 'power', 'constructor'].map(key => `Apple TV has no "${key}" button`))
})

test('a held arrow key moves on as fast as the TV follows and stops when released', async() => {
    const {remote, sent, answer, tick} = makeRemote()
    for (let i = 0; i < 20; i += 1) {
        remote.keyDown('dpad_down')
    }
    await tick()
    assert.equal(sent.length, 1)
    await answer()
    remote.keyDown('dpad_down')
    remote.keyDown('dpad_down')
    await tick()
    assert.equal(sent.length, 2)
    remote.keyUp('dpad_down')
    await answer()
    assert.equal(sent.length, 2)

    // Pressing the key several times is not holding it.
    for (let i = 0; i < 3; i += 1) {
        remote.keyDown('dpad_right')
        remote.keyUp('dpad_right')
    }
    await tick()
    await answer()
    await answer()
    await answer()
    assert.deepEqual(sent.slice(2), ['right', 'right', 'right'])
})

test('typed text is sent as words, before the button pressed after it', async() => {
    const {remote, sent, answer, tick} = makeRemote({typeDelayMs: 20})
    for (const letter of 'Şarkı') {
        remote.type(letter)
    }
    remote.keyDown('del')
    await tick()
    assert.deepEqual(sent, [])
    remote.keyDown('enter')
    await tick()
    await answer()
    // OK would add the letter that has the focus on the TV's keyboard.
    assert.deepEqual(sent, ['Şarkı\b', '/wda/performIoHidEvent 7:40'])
    await answer()

    remote.type('x')
    await new Promise(resolve => setTimeout(resolve, 60))
    assert.deepEqual(sent.slice(2), ['x'])

    // Keys without a meaning on the remote do nothing.
    remote.keyDown('f5')
    remote.keyDown('caps_lock')
    await tick()
    assert.equal(sent.length, 3)
})

test('the control page drives an Apple TV through its remote', async t => {
    const {default: wdaClientPlugin} = await import('../lib/units/ios-device/plugins/wda/client.js')
    const {default: wdaPlugin} = await import('../lib/units/ios-device/plugins/wda/index.js')
    const {default: db} = await import('../lib/db/index.js')
    const wires = await import('../lib/wire/wire.js')
    const {default: wireutil} = await import('../lib/wire/util.js')
    const {WireRouter} = await import('../lib/wire/router.js')
    t.mock.method(net.Socket.prototype, 'connect', function() {
        return this
    })
    t.mock.method(db, 'connect', async() => {})
    const options = {serial: TV, deviceName: 'Apple TV 4K', tv: true, wdaHost: '127.0.0.1', wdaPort: 8100, mjpegPort: 9100}
    const capabilities = []
    const router = new WireRouter().on(wires.CapabilitiesMessage, (channel, message) => capabilities.push(message)).handler()
    const push = {send: ([channel, data]) => router(channel, data)}
    const client = await wdaClientPlugin.invoke(options, {}, push, {extendedInfo: {width: 1920, height: 1080, scale: 1}})
    client.sessionId = 'tv-session'
    client.size()
    const requests = []
    // Like the real one, it resolves with nothing when WebDriverAgent refuses.
    let refused = false
    let keyboards = [{ELEMENT: 'keyboard'}]
    client.handleRequest = async({method, uri, body}) => {
        const path = new URL(uri).pathname.replace('/session/tv-session', '')
        requests.push([method, path, body])
        return refused ? undefined : {value: path === '/elements' ? keyboards : null}
    }
    const sub = new EventEmitter()
    const group = Object.assign(new EventEmitter(), {keepalive() {}})
    const wda = await wdaPlugin.invoke(options, push, sub, client, group)
    await wda.connect()
    assert.equal(capabilities.length, 1)
    assert.equal(capabilities[0].tv, true)
    assert.equal(capabilities[0].hasCursor, false)

    const receive = async(Type, message) => {
        sub.emit('message', 'solo', wireutil.pack(Type, message))
        await new Promise(resolve => setTimeout(resolve, 5))
        return requests.splice(0)
    }
    const button = name => [['POST', '/wda/pressButton', {name}]]
    assert.deepEqual(await receive(wires.KeyPressMessage, {key: 'back'}), button('menu'))
    assert.deepEqual(await receive(wires.KeyPressMessage, {key: 'home'}), button('home'))
    assert.deepEqual(await receive(wires.KeyDownMessage, {key: 'dpad_left'}), button('left'))
    assert.deepEqual(await receive(wires.KeyUpMessage, {key: 'dpad_left'}), [])
    assert.deepEqual(await receive(wires.KeyPressMessage, {key: 'volume_up'}), [])
    assert.deepEqual(await receive(wires.RotateMessage, {rotation: 90}), [])
    assert.deepEqual(await receive(wires.DashboardOpenMessage, {}),
        [['POST', '/wda/apps/activate', {bundleId: 'com.apple.TVSettings'}]])

    client.typeKeyDelay = 1
    assert.deepEqual(await receive(wires.TypeMessage, {text: 'enter'}), [['POST', '/wda/keys', {value: [...'enter']}]])
    const look = ['POST', '/elements', {using: 'class name', value: 'XCUIElementTypeKeyboard'}]
    await options.wdaClipboard.set('a b')
    assert.deepEqual(requests.splice(0), [look, ['POST', '/wda/keys', {value: ['a', ' ', 'b']}]])
    await assert.rejects(options.wdaClipboard.get(), /no clipboard/)
    // The real one says yes to text without an open field as well, and the text is gone.
    keyboards = []
    await assert.rejects(options.wdaClipboard.set('no text field'), /No text field is open/)
    assert.deepEqual(requests.splice(0), [look])
    refused = true
    await assert.rejects(options.wdaClipboard.set('no answer'), /did not take the text/)
    refused = false
    requests.splice(0)
    assert.deepEqual(await receive(wires.KeyPressMessage, {key: 'home'}), button('home'))

    await client.applyMjpegSettings()
    assert.equal(requests.splice(0)[0][1], '/appium/settings')

    // The last viewer left, which ended the session; the next press must not get lost.
    client.sessionId = null
    client.startSession = async() => {
        client.sessionId = 'next-session'
    }
    assert.deepEqual(await receive(wires.KeyPressMessage, {key: 'home'}),
        [['POST', '/session/next-session/wda/pressButton', {name: 'home'}]])
    client.sessionId = null
    client.startSession = async() => {
        throw new Error('WebDriverAgent does not answer')
    }
    await receive(wires.KeyPressMessage, {key: 'home'})
})

// Collects a plugin's handlers and the replies it sends.
const pluginBus = async() => {
    const {Envelope, TransactionDoneMessage} = await import('../lib/wire/wire.js')
    const {Any} = await import('../lib/wire/google/protobuf/any.js')
    const handlers = new Map()
    const router = {
        on(type, handler) {
            handlers.set(type, handler)
            return router
        }
    }
    const replies = []
    const push = {send: ([, data]) => replies.push(Any.unpack(Envelope.fromBinary(data).message, TransactionDoneMessage))}
    return {router, push, replies, receive: (type, message = {}) => handlers.get(type)('channel', message)}
}

test('an Apple TV is restarted over the network, and a failed restart is reported', async t => {
    const {RebootMessage} = await import('../lib/wire/wire.js')
    const calls = await useFakeXcrun(t, `echo "xcrun $@" >> "$calls"; [ ! -e "$calls-away" ] || { echo 'ERROR: not connected' >&2; exit 1; }`)
    const bin = process.env.PATH.split(delimiter)[0]
    await writeFile(join(bin, 'idevicediagnostics'), `#!/bin/sh\necho "idevicediagnostics $@" >> '${bin}/calls'\n[ "$2" != OLD-IPAD ]\n`, {mode: 0o755})
    const restart = async options => {
        const {router, push, replies, receive} = await pluginBus()
        await rebootPlugin.invoke(options, router, push)
        await receive(RebootMessage)
        return replies.map(({success, data}) => [success, data])
    }

    assert.deepEqual(await restart({serial: TV, tv: true}), [[true, 'success']])
    assert.deepEqual(await restart({serial: 'SIM', isSimulator: true}), [[true, 'success']])
    await writeFile(join(bin, 'calls-away'), '')
    assert.deepEqual(await restart({serial: TV, tv: true}), [[false, 'not connected']])
    // Below iOS 17 devicectl knows no phone. The one over USB does.
    assert.deepEqual(await restart({serial: 'OLD-IPHONE'}), [[true, 'success']])
    assert.deepEqual(await restart({serial: 'OLD-IPAD'}), [[false, 'not connected']])
    assert.deepEqual(await restart({serial: 'SIM', isSimulator: true}), [[false, 'simctl could not restart the simulator']])
    assert.deepEqual(await calls(), [
        `xcrun devicectl device reboot --device ${TV}`,
        'xcrun simctl shutdown SIM', 'xcrun simctl boot SIM',
        `xcrun devicectl device reboot --device ${TV}`,
        'xcrun devicectl device reboot --device OLD-IPHONE', 'idevicediagnostics -u OLD-IPHONE restart',
        'xcrun devicectl device reboot --device OLD-IPAD', 'idevicediagnostics -u OLD-IPAD restart',
        'xcrun simctl shutdown SIM'
    ])
})

test('an Apple TV answers that it has no log stream', async t => {
    const {default: devicelogPlugin} = await import('../lib/units/ios-device/plugins/devicelog.js')
    const {default: db} = await import('../lib/db/index.js')
    const {LogcatStartMessage} = await import('../lib/wire/wire.js')
    t.mock.method(db, 'connect', async() => {})
    const {router, push, replies, receive} = await pluginBus()
    await devicelogPlugin.invoke({serial: TV, tv: true}, push, router, new EventEmitter(), new EventEmitter())
    await receive(LogcatStartMessage)
    assert.equal(replies.length, 1)
    assert.equal(replies[0].success, false)
    assert.match(replies[0].data, /no log stream/)
})

test('viewers of an Apple TV get an upright picture and WebDriverAgent is asked for nothing tvOS lacks', async t => {
    const {default: streamPlugin} = await import('../lib/units/ios-device/plugins/screen/wda-stream.js')
    const {default: WebRtcTransport} = await import('../lib/units/device/plugins/screen/webrtc.js')
    const {default: lifecycle} = await import('../lib/util/lifecycle.js')
    const {encode} = await import('../lib/util/jwtutil.js')
    const picture = Buffer.from([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9])
    const mjpeg = http.createServer((request, response) => {
        response.writeHead(200, {'content-type': 'multipart/x-mixed-replace; boundary=--BoundaryString'})
        const timer = setInterval(() => response.write(Buffer.concat([
            Buffer.from(`--BoundaryString\r\nContent-type: image/jpeg\r\nContent-Length: ${picture.length}\r\n\r\n`),
            picture, Buffer.from('\r\n\r\n')
        ])), 20)
        response.on('close', () => clearInterval(timer))
    }).listen(0, '127.0.0.1')
    const reserved = net.createServer().listen(0, '127.0.0.1')
    await Promise.all([once(mjpeg, 'listening'), once(reserved, 'listening')])
    const screenPort = reserved.address().port
    reserved.close()
    await once(reserved, 'close')

    const asked = []
    const ask = name => async() => {
        asked.push(name)
        return null
    }
    const client = {
        sessionId: 'tv-session', deviceType: 'Apple TV', orientation: 'LANDSCAPE', runtimeSettings: {},
        async startSession() {}, stopSession: ask('stop session'), getOrientation: ask('orientation'),
        foldableRotation: ask('fold'), rotation: ask('rotate'), updateRuntimeSettings() {}, setViewportScaling() {}
    }
    const group = Object.assign(new EventEmitter(), {get: async() => ({email: 'a@example.com'}), isAutomation: () => false})
    const options = {
        serial: TV, tv: true, secret: 'secret', screenPort, wdaHost: '127.0.0.1', mjpegPort: mjpeg.address().port,
        screenCaptureMode: 'mjpeg', screenWebrtc: false
    }
    const observed = lifecycle.cleanups.length
    await streamPlugin.invoke(options, {}, {}, client, {}, group)
    t.after(() => {
        lifecycle.cleanups.splice(observed).forEach(stop => stop())
        mjpeg.close()
        mjpeg.closeAllConnections()
    })

    // The user prefers another source; an Apple TV has only this one.
    const switched = t.mock.method(WebRtcTransport.prototype, 'updateCaptureOptions', () => {})
    options.setScreenCaptureMode('native')
    assert.equal(switched.mock.callCount(), 0)

    const token = encode({payload: {email: 'a@example.com', name: 'A'}, secret: 'secret'})
    const viewer = new WebSocket(`ws://127.0.0.1:${screenPort}`, [`access_token.${token}`])
    const texts = []
    const frame = new Promise(resolve => viewer.on('message', (data, binary) => {
        if (binary) {
            return resolve(data)
        }
        texts.push(JSON.parse(data))
        if (texts.length === 2) {
            viewer.send('on')
        }
    }))
    assert.deepEqual(await frame, picture)
    assert.equal(texts[0].type, 'auth_success')
    assert.deepEqual(texts[1], {type: 'orientation', rotation: 0})
    viewer.close()
    await once(viewer, 'close')
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.deepEqual(asked, ['stop session'])
})
