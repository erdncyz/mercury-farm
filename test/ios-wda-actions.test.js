import assert from 'node:assert/strict'
import net from 'node:net'
import http from 'node:http'
import test from 'node:test'
import wdaClientPlugin, {
    buildAppSwitcherGesture,
    buildTapActions,
    createWdaSessionWithRecovery,
    hasPhysicalHomeButton,
    isPointerAction,
    nextQueuedGesture,
    QUEUED_TAP_MAX_AGE_MS,
    toWdaKeyValue,
    wdaMjpegScaling,
    watchWdaMjpeg
} from '../lib/units/ios-device/plugins/wda/client.js'
import {asciiparser} from '../lib/units/ios-device/plugins/util/iosutil.js'
import {displayBaseline, resolveInfoSession} from '../lib/units/ios-device/plugins/info/index.js'
import db from '../lib/db/index.js'

test('iOS display dimensions stay portrait when a worker starts in landscape', () => {
    const portrait = {width: 402, height: 874}
    const landscape = {width: 874, height: 402}
    assert.deepEqual(displayBaseline(landscape, 'iPhone'), portrait)
    assert.deepEqual(displayBaseline(portrait, 'iPhone'), portrait)
    assert.deepEqual(displayBaseline({width: 1180, height: 820}, 'iPad'), {width: 820, height: 1180})
    assert.deepEqual(displayBaseline(landscape, 'Apple TV'), landscape)
})

test('device info reuses an active WDA session instead of replacing it', async() => {
    let createCalls = 0
    const result = await resolveInfoSession({
        getStatus: async() => ({sessionId: 'appium-session', value: {os: {sdkVersion: '18.2'}}}),
        createSession: async() => {
            createCalls += 1
            return {sessionId: 'new-session'}
        }
    })

    assert.deepEqual(result, {sessionId: 'appium-session', sdkVersion: '18.2', reused: true})
    assert.equal(createCalls, 0)
})

test('device info creates a WDA session when none is active or status fails', async() => {
    const created = {sessionId: 'new-session', value: {capabilities: {sdkVersion: '17.4'}}}
    const withoutSession = await resolveInfoSession({
        getStatus: async() => ({value: {}}),
        createSession: async() => created
    })
    const statusFailed = await resolveInfoSession({
        getStatus: async() => {
            throw new Error('ECONNREFUSED')
        },
        createSession: async() => created
    })

    assert.deepEqual(withoutSession, {sessionId: 'new-session', sdkVersion: '17.4', reused: false})
    assert.deepEqual(statusFailed, withoutSession)
})

test('restarts WDA once when session bootstrap times out', async() => {
    let createCalls = 0
    let restartCalls = 0
    const result = await createWdaSessionWithRecovery({
        createSession: async() => {
            createCalls += 1
            if (createCalls === 1) {
                throw new Error('ESOCKETTIMEDOUT')
            }
            return {sessionId: 'recovered-session'}
        },
        restartWda: async() => {
            restartCalls += 1
        }
    })

    assert.equal(result.sessionId, 'recovered-session')
    assert.equal(createCalls, 2)
    assert.equal(restartCalls, 1)
})

test('recovers a missing session id and accepts nested WDA responses', async() => {
    let createCalls = 0
    let restartCalls = 0
    const result = await createWdaSessionWithRecovery({
        createSession: async() => {
            createCalls += 1
            return createCalls === 1 ? {value: {}} : {value: {sessionId: 'nested-session'}}
        },
        restartWda: async() => {
            restartCalls += 1
        }
    })

    assert.equal(result.sessionId, 'nested-session')
    assert.equal(restartCalls, 1)
})

test('does not loop indefinitely when WDA session recovery fails', async() => {
    let createCalls = 0
    let restartCalls = 0
    await assert.rejects(() => createWdaSessionWithRecovery({
        createSession: async() => {
            createCalls += 1
            throw new Error(`failure-${createCalls}`)
        },
        restartWda: async() => {
            restartCalls += 1
        }
    }), /failure-2/)

    assert.equal(createCalls, 2)
    assert.equal(restartCalls, 1)
})

async function makeGestureClient(t, extendedInfo = {width: 1640, height: 2360, scale: 2}) {
    const sockets = []
    const connect = t.mock.method(net.Socket.prototype, 'connect', function() {
        sockets.push(this)
        return this
    })
    const connectDb = t.mock.method(db, 'connect', async() => {})
    let client
    try {
        client = await wdaClientPlugin.invoke({
            serial: 'gesture-test',
            wdaHost: '127.0.0.1',
            wdaPort: 8100,
            mjpegPort: 9100
        }, {}, {send() {}}, {extendedInfo})
    }
    finally {
        connect.mock.restore()
        connectDb.mock.restore()
    }
    t.after(() => sockets.forEach(socket => {
        socket.removeAllListeners()
        socket.destroy()
    }))
    client.sessionId = 'gesture-session'
    client.deviceType = 'iPad'
    client.orientation = 'PORTRAIT'
    const requests = []
    client.handleRequest = async(request) => {
        requests.push(request)
        return {value: null}
    }
    return {client, requests}
}

test('distinguishes both landscape directions when reconnecting to a rotated device', async(t) => {
    const {client} = await makeGestureClient(t)
    for (const [z, expected] of [
        [270, 'LANDSCAPE'],
        [90, 'UIA_DEVICE_ORIENTATION_LANDSCAPERIGHT'],
        [-1, 'UIA_DEVICE_ORIENTATION_LANDSCAPERIGHT'],
        [180, 'UIA_DEVICE_ORIENTATION_PORTRAIT_UPSIDEDOWN'],
        [0, 'PORTRAIT']
    ]) {
        client.handleRequest = async(req) => {
            assert.equal(req.uri.endsWith('/rotation'), true)
            return {value: {x: 0, y: 0, z}}
        }
        await client.getOrientation()
        assert.equal(client.orientation, expected)
    }
})

test('retains rapid taps during rotation and discards them on a session change', async(t) => {
    const {client, requests} = await makeGestureClient(t, {width: 1206, height: 2622, scale: 3})
    client.size()
    await client.rotation({orientation: 'LANDSCAPE'})
    client.tap({x: 0.25, y: 0.5})
    const first = client.touchUp()
    client.tap({x: 0.75, y: 0.5})
    const second = client.touchUp()
    const actions = () => requests.filter(r => r.uri.endsWith('/actions'))
    assert.equal(actions().length, 0)
    await Promise.all([first, second])
    assert.deepEqual(actions().map(r => r.body.actions[0].actions[0].x), [218.5, 655.5])

    await client.rotation({orientation: 'PORTRAIT'})
    client.tap({x: 0.5, y: 0.5})
    const stale = client.touchUp()
    client.sessionId = 'different-session'
    await stale
    assert.equal(actions().length, 2)
})

test('keeps the selected iPad pane coordinates and duration for a long vertical swipe', async(t) => {
    const {client, requests} = await makeGestureClient(t)
    await client.swipe({fromX: 0.15, fromY: 0.8, toX: 0.15, toY: 0.2, duration: 0.12})

    assert.equal(requests.length, 1)
    assert.equal(requests[0].uri, 'http://127.0.0.1:8100/session/gesture-session/actions')
    assert.equal(requests[0].body.actions[0].id, 'mercury-screen')
    assert.deepEqual(requests[0].body.actions[0].actions, [
        {type: 'pointerMove', duration: 0, x: 123, y: 944},
        {type: 'pointerDown', button: 0},
        {type: 'pause', duration: 0},
        {type: 'pointerMove', duration: 120, x: 123, y: 236},
        {type: 'pointerUp'}
    ])
    assert.equal(isPointerAction(requests[0].body), true)
})

test('preserves horizontal swipe endpoints rather than replacing them with a direction', async(t) => {
    const {client, requests} = await makeGestureClient(t)
    await client.swipe({fromX: 0.9, fromY: 0.5, toX: 0.1, toY: 0.5, duration: 0.4})

    assert.equal(requests[0].uri.endsWith('/actions'), true)
    assert.deepEqual(requests[0].body.actions[0].actions[0], {
        type: 'pointerMove', duration: 0, x: 738, y: 590
    })
    assert.deepEqual(requests[0].body.actions[0].actions[3], {
        type: 'pointerMove', duration: 400, x: 82, y: 590
    })
})

test('maps swipe coordinates in both landscape orientations regardless of initial screen orientation', async(t) => {
    for (const extendedInfo of [
        {width: 1640, height: 2360, scale: 2},
        {width: 2360, height: 1640, scale: 2}
    ]) {
        for (const orientation of ['LANDSCAPE', 'UIA_DEVICE_ORIENTATION_LANDSCAPERIGHT']) {
            const {client, requests} = await makeGestureClient(t, extendedInfo)
            client.orientation = orientation
            await client.swipe({fromX: 0.1, fromY: 0.2, toX: 0.3, toY: 0.4, duration: 0.2})

            assert.deepEqual(requests[0].body.actions[0].actions[0], {
                type: 'pointerMove', duration: 0, x: 118, y: 164
            })
            assert.deepEqual(requests[0].body.actions[0].actions[3], {
                type: 'pointerMove', duration: 200, x: 354, y: 328
            })
        }
    }
})

test('waits for an in-flight swipe and replays the latest queued swipe without overlapping requests', async(t) => {
    const {client} = await makeGestureClient(t)
    const requests = []
    let finishFirst
    client.handleRequest = request => {
        requests.push(request)
        return requests.length === 1
            ? new Promise(resolve => { finishFirst = resolve })
            : Promise.resolve({value: null})
    }
    const firstSwipe = client.swipe({fromX: 0.1, fromY: 0.8, toX: 0.1, toY: 0.2, duration: 0.2})
    t.after(async() => {
        finishFirst?.({value: null})
        await firstSwipe
    })
    assert.equal(typeof firstSwipe?.then, 'function')

    // WDA can still be processing an action after 2.5 seconds. Releasing its
    // client lock early would submit another action to the same XCTest queue.
    client.swipeStartedAt = Date.now() - 3000
    client.swipe({fromX: 0.2, fromY: 0.8, toX: 0.2, toY: 0.2, duration: 0.2})
    client.swipe({fromX: 0.3, fromY: 0.8, toX: 0.3, toY: 0.2, duration: 0.2})
    assert.equal(requests.length, 1)

    finishFirst({value: null})
    await firstSwipe
    assert.equal(requests.length, 2)
    assert.equal(requests[1].body.actions[0].actions[0].x, 246)
})

test('does not turn the touch-up ending a swipe into a tap', async(t) => {
    const {client, requests} = await makeGestureClient(t)
    client.tap({x: 0.15, y: 0.8})
    await client.swipe({fromX: 0.15, fromY: 0.8, toX: 0.15, toY: 0.2, duration: 0.12})
    await client.touchUp()

    assert.equal(requests.length, 1)
})

test('keeps taps and double taps aligned with landscape swipe coordinates', async(t) => {
    const {client, requests} = await makeGestureClient(t)
    client.orientation = 'UIA_DEVICE_ORIENTATION_LANDSCAPERIGHT'
    client.size()
    client.tap({x: 0.1, y: 0.2})
    await client.touchUp()
    await client.doubleClick()

    assert.deepEqual(requests[0].body.actions[0].actions[0], {
        type: 'pointerMove', duration: 0, x: 118, y: 164
    })
    assert.equal(requests[1].uri.endsWith('/wda/doubleTap'), true)
    assert.deepEqual(requests[1].body, {x: 118, y: 164})
})

test('keeps Apple TV swipe rejection and directional button taps', async(t) => {
    const {client, requests} = await makeGestureClient(t, {width: 1920, height: 1080, scale: 1})
    client.deviceType = 'Apple TV'
    await client.swipe({fromX: 0.1, fromY: 0.8, toX: 0.1, toY: 0.2, duration: 0.2})
    assert.equal(requests.length, 0)

    client.tap({x: 0.1, y: 0.5})
    await client.touchUp()
    assert.equal(requests[0].uri.endsWith('/wda/pressButton'), true)
    assert.deepEqual(requests[0].body, {name: 'left'})
})

test('sends W3C arrow and escape keys to iPhone and iPad', async(t) => {
    const {client, requests} = await makeGestureClient(t)
    for (const key of ['a', 'dpad_left', 'dpad_up', 'dpad_right', 'dpad_down', 'escape', ' ']) {
        client.typeKey({value: [asciiparser(key)]})
    }
    assert.equal(requests.length, 1)
    assert.deepEqual(
        requests[0].body.actions[0].actions.filter(action => action.type === 'keyDown').map(action => action.value),
        ['a', '\uE012', '\uE013', '\uE014', '\uE015', '\uE00C', ' ']
    )
})

test('keeps Apple TV remote codes for arrow keys', async(t) => {
    const {client, requests} = await makeGestureClient(t, {width: 1920, height: 1080, scale: 1})
    client.deviceType = 'Apple TV'
    assert.equal(toWdaKeyValue('\v', 'Apple TV'), '\v')
    client.typeKeyDelay = 1
    client.typeKey({value: [asciiparser('dpad_left')]})
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(requests.length, 1)
    assert.deepEqual(requests[0].body, {name: 'left'})
})

test('requests the JSON tree without customActions', async(t) => {
    const {client, requests} = await makeGestureClient(t)
    await client.getTreeElements()
    assert.equal(new URL(requests[0].uri).searchParams.get('excluded_attributes'), 'customActions')
})

test('recognizes an iOS pointer tap', () => {
    assert.equal(isPointerAction({
        actions: [{
            type: 'pointer',
            actions: [
                {type: 'pointerMove', duration: 0, x: 100, y: 200},
                {type: 'pointerDown', button: 0},
                {type: 'pointerMove', duration: 0, x: 100, y: 200},
                {type: 'pointerUp'}
            ]
        }]
    }), true)
})

test('recognizes an iOS pointer swipe', () => {
    assert.equal(isPointerAction({
        actions: [{
            type: 'pointer',
            actions: [
                {type: 'pointerDown', button: 0},
                {type: 'pause', duration: 40},
                {type: 'pointerMove', duration: 300, x: 100, y: 200},
                {type: 'pointerUp'}
            ]
        }]
    }), true)
})

test('does not classify keyboard actions as pointer gestures', () => {
    assert.equal(isPointerAction({
        actions: [{type: 'key', actions: [{type: 'keyDown', value: 'a'}]}]
    }), false)
})

test('taps with a single down/up pair and no redundant pointer move', () => {
    const body = buildTapActions(120, 340)
    assert.equal(body.actions[0].id, 'mercury-screen')
    assert.equal(isPointerAction(body), true)
    assert.deepEqual(body.actions[0].actions, [
        {type: 'pointerMove', duration: 0, x: 120, y: 340},
        {type: 'pointerDown', button: 0},
        {type: 'pause', duration: 50},
        {type: 'pointerUp'}
    ])
})

test('replays queued taps and swipes in the order the user made them', () => {
    const now = 10_000
    assert.equal(nextQueuedGesture({queuedAt: now - 100}, {queuedAt: now - 50}, now), 'tap')
    assert.equal(nextQueuedGesture({queuedAt: now - 50}, {queuedAt: now - 100}, now), 'swipe')
    assert.equal(nextQueuedGesture({queuedAt: now - 100}, null, now), 'tap')
    assert.equal(nextQueuedGesture(null, {queuedAt: now}, now), 'swipe')
    assert.equal(nextQueuedGesture(null, null, now), null)
})

test('drops a tap that waited too long behind a stuck swipe', () => {
    const now = 10_000
    assert.equal(nextQueuedGesture({queuedAt: now - QUEUED_TAP_MAX_AGE_MS - 1}, null, now), 'stale-tap')
    assert.equal(nextQueuedGesture({queuedAt: now - QUEUED_TAP_MAX_AGE_MS}, null, now), 'tap')
})

test('detects home-button iPhones from their point size', () => {
    assert.equal(hasPhysicalHomeButton({width: 375, height: 667}), true)
    assert.equal(hasPhysicalHomeButton({width: 736, height: 414}), true)
    assert.equal(hasPhysicalHomeButton({width: 402, height: 874}), false)
    assert.equal(hasPhysicalHomeButton({width: 820, height: 1180}), false)
    assert.equal(hasPhysicalHomeButton(null), false)
})

test('opens the app switcher with a bottom-edge drag that holds mid-screen', () => {
    assert.deepEqual(buildAppSwitcherGesture({width: 402, height: 874}), {
        fromX: 201,
        fromY: 872,
        toX: 201,
        toY: 437,
        pressDuration: 0.05,
        velocity: 1000,
        holdDuration: 0.8
    })
})

const quietLog = {info() {}, warn() {}}
const delay = (ms) => new Promise(r => setTimeout(r, ms))

function listen(onConnection) {
    return new Promise((resolve) => {
        const server = net.createServer(onConnection)
        server.listen(0, '127.0.0.1', () => resolve(server))
    })
}

test('reconnects to WDA MJPEG after a brief drop instead of reporting it lost', async() => {
    let connections = 0
    const server = await listen((conn) => {
        connections += 1
        if (connections === 1) {
            conn.destroy()
        }
    })
    let lost = 0
    const watcher = watchWdaMjpeg({
        socket: new net.Socket(),
        port: server.address().port,
        host: '127.0.0.1',
        log: quietLog,
        onLost: () => { lost += 1 },
        retryDelayMs: 10
    })
    await delay(200)
    watcher.stop()
    server.close()

    assert.equal(connections, 2)
    assert.equal(lost, 0)
})

test('reports WDA MJPEG lost once reconnects are exhausted without crashing on refusal', async() => {
    const server = await listen(() => {})
    const {port} = server.address()
    await new Promise(r => server.close(r))

    let lost = 0
    watchWdaMjpeg({
        socket: new net.Socket(),
        port,
        host: '127.0.0.1',
        log: quietLog,
        onLost: () => { lost += 1 },
        attempts: 2,
        retryDelayMs: 10
    })
    await delay(300)

    assert.equal(lost, 1)
})

test('resets the WDA MJPEG reconnect budget after a stable connection', async() => {
    const sockets = []
    const server = await listen((conn) => sockets.push(conn))
    let lost = 0
    const watcher = watchWdaMjpeg({
        socket: new net.Socket(),
        port: server.address().port,
        host: '127.0.0.1',
        log: quietLog,
        onLost: () => { lost += 1 },
        attempts: 1,
        retryDelayMs: 10,
        stableMs: 30
    })
    for (let i = 0; i < 3; i++) {
        await delay(80)
        sockets.at(-1).destroy()
    }
    await delay(80)
    watcher.stop()
    server.close()

    assert.equal(sockets.length, 4)
    assert.equal(lost, 0)
})

test('does not report WDA MJPEG lost while WDA is deliberately restarting', async() => {
    const sockets = []
    const server = await listen((conn) => sockets.push(conn))
    let lost = 0
    const watcher = watchWdaMjpeg({
        socket: new net.Socket(),
        port: server.address().port,
        host: '127.0.0.1',
        log: quietLog,
        onLost: () => { lost += 1 },
        attempts: 1,
        retryDelayMs: 10
    })
    await delay(50)
    const release = watcher.suspend()
    sockets.at(-1).destroy()
    await delay(100)
    assert.equal(sockets.length, 1)

    release()
    await delay(50)
    watcher.stop()
    server.close()

    assert.equal(sockets.length, 2)
    assert.equal(lost, 0)
})

test('watches WDA MJPEG again when a WDA restart never finishes', async() => {
    const sockets = []
    const server = await listen((conn) => sockets.push(conn))
    let lost = 0
    const watcher = watchWdaMjpeg({
        socket: new net.Socket(),
        port: server.address().port,
        host: '127.0.0.1',
        log: quietLog,
        onLost: () => { lost += 1 },
        retryDelayMs: 10,
        maxSuspendMs: 60
    })
    await delay(30)
    const release = watcher.suspend()
    sockets.at(-1).destroy()
    await delay(150)
    assert.equal(sockets.length, 2)

    // A late release of the expired suspension must not end a newer one.
    const newer = watcher.suspend()
    release()
    sockets.at(-1).destroy()
    await delay(30)
    assert.equal(sockets.length, 2)
    newer()
    await delay(30)
    watcher.stop()
    server.close()

    assert.equal(sockets.length, 3)
    assert.equal(lost, 0)
})

test('carries the per-user iOS screen capture mode over the wire', async() => {
    const {ApplyIosRuntimeSettingsMessage} = await import('../lib/wire/wire.js')
    const encode = (screenCaptureMode) => ApplyIosRuntimeSettingsMessage.fromBinary(
        ApplyIosRuntimeSettingsMessage.toBinary(ApplyIosRuntimeSettingsMessage.create({typeKeyDelayMs: 80, screenCaptureMode}))
    )

    assert.equal(encode('auto').screenCaptureMode, 'auto')
    assert.equal(encode('').screenCaptureMode, '')
    assert.equal(encode(undefined).screenCaptureMode, undefined)
})

test('invalid WDA sessions recover once with a fresh URL and never replay mutations', async(t) => {
    const {client} = await makeGestureClient(t)
    delete client.handleRequest
    const calls = []
    const server = http.createServer((req, res) => {
        calls.push(req.url)
        res.setHeader('content-type', 'application/json')
        if (req.url === '/session/new/rotation') {
            res.end(JSON.stringify({value: {z: 90}}))
            return
        }
        res.writeHead(404)
        res.end(JSON.stringify({value: {error: 'invalid session id', message: 'Session does not exist'}}))
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => {
        server.close()
        server.closeAllConnections()
    })
    const base = `http://127.0.0.1:${server.address().port}`
    let starts = 0
    client.startSession = async() => {
        starts++
        client.sessionId = 'new'
    }
    const get = {method: 'GET', uri: base + '/session/gesture-session/rotation', json: true}
    assert.deepEqual(await client.handleRequest(get), {value: {z: 90}})
    assert.deepEqual(calls, ['/session/gesture-session/rotation', '/session/new/rotation'])
    client.sessionId = 'gesture-session'
    await client.handleRequest({...get, method: 'POST'})
    assert.equal(calls.length, 3)
    await client.handleRequest({...get, method: 'DELETE'})
    assert.equal(starts, 2)
    client.sessionId = 'gesture-session'
    client.startSession = async() => { throw new Error('unavailable') }
    assert.equal(await client.handleRequest(get), undefined)
    assert.equal(calls.length, 5)
})

test('device info reports the installed iOS version instead of the WDA build SDK', async() => {
    for (const version of ['26.7.3', '17.4']) {
        const result = await resolveInfoSession({
            getStatus: async() => ({sessionId: 'existing', value: {os: {version, sdkVersion: '27.2'}}}),
            createSession: async() => assert.fail('must preserve the session')
        })
        assert.equal(result.sdkVersion, version)
    }
})

test('rotation polls back off while WDA is unreachable, then resume on recovery', async(t) => {
    const {client} = await makeGestureClient(t)
    let now = 1000
    t.mock.method(Date, 'now', () => now)
    let calls = 0
    client.handleRequest = async() => ++calls <= 2 ? null : {value: {z: 270}}
    await client.getOrientation()
    now += 400
    await client.getOrientation()
    assert.equal(calls, 1)
    now += 400
    await client.getOrientation()
    now += 800
    await client.getOrientation()
    assert.equal(calls, 2)
    now += 800
    await client.getOrientation()
    assert.equal(client.orientation, 'LANDSCAPE')
    await client.getOrientation()
    assert.equal(calls, 4)
})

test('real devices never ask WDA to rescale MJPEG frames', () => {
    // Rescaling on the device got WDA killed for CPU on the iPad Air and iPhone 16 Pro Max.
    assert.equal(wdaMjpegScaling(70, {isSimulator: false}), 100)
    assert.equal(wdaMjpegScaling(50, {isSimulator: false}), 100)
    assert.equal(wdaMjpegScaling(70, {isSimulator: true}), 70)
})

test('manual input on the WDA path keeps the owner session alive', async() => {
    const {default: wdaPlugin} = await import('../lib/units/ios-device/plugins/wda/index.js')
    const {default: wire} = await import('../lib/wire/index.js')
    const {default: wireutil} = await import('../lib/wire/util.js')
    const {EventEmitter} = await import('node:events')
    const sub = new EventEmitter()
    const group = new EventEmitter()
    let alive = 0
    group.keepalive = () => alive++
    const taps = []
    const wda = await wdaPlugin.invoke(
        {serial: 'ipad', deviceName: 'iPad'},
        {send() {}},
        sub,
        {tap: message => taps.push(message), touchUp() {}, resetRuntimeSettings() {}},
        group
    )
    await wda.connect()

    sub.emit('message', 'solo', wireutil.envelope(new wire.TouchDownMessage(1, 0, 0.5, 0.5, 0.5)))
    assert.equal(taps.length, 1)
    assert.equal(alive, 1)
    sub.emit('message', 'solo', wireutil.envelope(new wire.TouchUpMessage(2, 0)))
    assert.equal(alive, 2)
})

test('the screen capture is reopened once a WDA restart has succeeded', async t => {
    t.mock.method(net.Socket.prototype, 'connect', function() {
        return this
    })
    t.mock.method(db, 'connect', async() => {})
    const calls = []
    let fail = false
    const options = {
        serial: 'reopen-test',
        wdaHost: '127.0.0.1',
        wdaPort: 8100,
        mjpegPort: 9100,
        restartWda: async() => {
            calls.push('restart')
            if (fail) {
                throw new Error('no WDA')
            }
        },
        reopenScreenCapture: () => calls.push('reopen')
    }
    const client = await wdaClientPlugin.invoke(options, {}, {send() {}}, {extendedInfo: {}})
    client.startSession = async() => calls.push('session')
    await client.recoverScreenCapture('unexpected WDA exit')
    assert.deepEqual(calls.splice(0), ['restart', 'reopen', 'session'])

    fail = true
    await assert.rejects(client.recoverScreenCapture('unexpected WDA exit'), /no WDA/)
    assert.deepEqual(calls, ['restart'])
})

test('only a simulator lets WDA turn landscape frames itself', async t => {
    const {client} = await makeGestureClient(t)
    const settings = client.buildWdaSessionSettings()
    assert.equal(settings.mjpegFixOrientation, false)
    assert.equal(settings.mjpegScalingFactor, 100)
})
