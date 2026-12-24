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

async function makeGestureClient(t, extendedInfo = {width: 1640, height: 2360, scale: 2}, options = {}) {
    const sockets = []
    const connect = t.mock.method(net.Socket.prototype, 'connect', function() {
        sockets.push(this)
        return this
    })
    const connectDb = t.mock.method(db, 'connect', async() => {})
    const info = {extendedInfo, reportSize() {}}
    let client
    try {
        client = await wdaClientPlugin.invoke({
            serial: 'gesture-test',
            wdaHost: '127.0.0.1',
            wdaPort: 8100,
            mjpegPort: 9100,
            ...options
        }, {}, {send() {}}, info)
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
    return {client, requests, info}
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

test('waits for an in-flight swipe and replays the queued swipes in order without overlapping requests', async(t) => {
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
    await new Promise(resolve => setImmediate(resolve))
    // Each is a gesture of the user: the second does not replace the first.
    assert.deepEqual(requests.slice(1).map(request => request.body.actions[0].actions[0].x), [164, 246])
})

test('keeps the last three swipes that wait and drops one that waited too long', async(t) => {
    const {client} = await makeGestureClient(t)
    const requests = []
    let finishFirst
    client.handleRequest = request => {
        requests.push(request)
        return requests.length === 1
            ? new Promise(resolve => { finishFirst = resolve })
            : Promise.resolve({value: null})
    }
    const swipe = fromX => client.swipe({fromX, fromY: 0.8, toX: fromX, toY: 0.2, duration: 0.2})
    const firstSwipe = swipe(0.1)
    for (const fromX of [0.2, 0.3, 0.4, 0.5]) {
        swipe(fromX)
    }
    // The user has moved on from what they did more than three seconds ago.
    client.pendingSwipes[0].queuedAt -= QUEUED_TAP_MAX_AGE_MS + 1

    finishFirst({value: null})
    await firstSwipe
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(requests.slice(1).map(request => request.body.actions[0].actions[0].x), [328, 410])
    assert.equal(client.isGestureActive(), false)
})

test('does not turn the touch-up ending a swipe into a tap', async(t) => {
    const {client, requests} = await makeGestureClient(t)
    client.tap({x: 0.15, y: 0.8})
    await client.swipe({fromX: 0.15, fromY: 0.8, toX: 0.15, toY: 0.2, duration: 0.12})
    await client.touchUp()

    assert.equal(requests.length, 1)
})

test('a touch before the display was measured has it measured for the next one', async(t) => {
    const {client, requests, info} = await makeGestureClient(t, {})
    info.reportSize = () => setTimeout(() => Object.assign(info.extendedInfo, {width: 1170, height: 2532, scale: 3}))
    const touch = async() => {
        client.tap({x: 0.5, y: 0.5})
        await client.touchUp()
        await new Promise(resolve => setTimeout(resolve, 5))
        return requests.splice(0).map(({body}) => body.actions[0].actions[0])
    }
    assert.deepEqual(await touch(), [])
    const [{x, y}] = await touch()
    assert.deepEqual([x, y], [195, 422])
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

    for (const [x, y] of [[0.1, 0.5], [0.9, 0.5], [0.5, 0.9], [0.5, 0.1], [0.5, 0.5]]) {
        client.tap({x, y})
        await client.touchUp()
    }
    assert.ok(requests.every(request => request.uri.endsWith('/session/gesture-session/wda/pressButton')))
    assert.deepEqual(requests.map(request => request.body.name), ['left', 'right', 'down', 'up', 'select'])

    // Holding select opens the menu of an app or a poster.
    client.tap({x: 0.5, y: 0.5})
    client.tapStartAt -= 1500
    await client.touchUp()
    assert.deepEqual(requests.at(-1).body, {name: 'select', duration: 1})
})

const pressedKeys = request => request.body.actions[0].actions
    .filter(action => action.type === 'keyDown')
    .map(action => action.value)

test('sends W3C arrow and escape keys to iPhone and iPad', async(t) => {
    const {client, requests} = await makeGestureClient(t)
    for (const key of ['a', 'dpad_left', 'dpad_up', 'dpad_right', 'dpad_down', 'escape', ' ']) {
        client.typeKey({value: [asciiparser(key)]})
    }
    await client.typing
    assert.equal(requests.length, 1)
    assert.deepEqual(pressedKeys(requests[0]), ['a', '\uE012', '\uE013', '\uE014', '\uE015', '\uE00C', ' '])
})

test('sends the other special keys as W3C codes and never as their names', () => {
    assert.deepEqual(
        ['page_up', 'page_down', 'move_home', 'move_end', 'forward_del', 'f1', 'f12'].map(asciiparser),
        ['\uE00E', '\uE00F', '\uE011', '\uE010', '\uE017', '\uE031', '\uE03C']
    )
    assert.deepEqual(['caps_lock', 'num_lock', 'insert', 'menu', 'home'].map(asciiparser), [null, null, null, null, null])
})

test('types a text character by character, because WebDriverAgent takes only the first of a value', async(t) => {
    const {client, requests} = await makeGestureClient(t)
    client.typeKeyDelay = 1
    client.typeText('home \u011f\u{1F44D}\u{1F3FD}\n')
    await new Promise(resolve => setTimeout(resolve, 20))
    await client.typing

    assert.equal(requests.length, 1)
    assert.deepEqual(pressedKeys(requests[0]), ['h', 'o', 'm', 'e', ' ', '\u011f', '\u{1F44D}\u{1F3FD}', '\r'])
})

test('sends a long text in parts, in order, and not to the next user', async(t) => {
    const {client} = await makeGestureClient(t)
    const requests = []
    const finish = []
    client.handleRequest = request => {
        requests.push(request)
        return new Promise(resolve => finish.push(resolve))
    }
    const settle = () => new Promise(resolve => setTimeout(resolve, 10))
    client.typeText('x'.repeat(149) + ' ')
    await settle()
    assert.deepEqual(requests.map(request => pressedKeys(request).length), [60])

    finish[0]({value: null})
    await settle()
    assert.deepEqual(requests.map(request => pressedKeys(request).length), [60, 60])

    client.sessionId = 'session-of-the-next-user'
    finish[1]({value: null})
    await client.typing
    assert.equal(requests.length, 2)
})

test('a rotation that iOS refuses leaves the orientation as it was', async(t) => {
    const {client} = await makeGestureClient(t)
    client.handleRequest = async() => {}
    await assert.rejects(client.rotation({orientation: 'LANDSCAPE'}), /did not turn/)
    assert.equal(client.orientation, 'PORTRAIT')
    assert.equal(client.isRotating, false)

    // Trying again is no repetition of a rotation that succeeded.
    client.handleRequest = async() => ({value: null})
    await client.rotation({orientation: 'LANDSCAPE'})
    assert.equal(client.orientation, 'LANDSCAPE')
})

test('Home works on a screen that iOS refuses to turn back', async(t) => {
    const {client} = await makeGestureClient(t)
    client.orientation = 'LANDSCAPE'
    const asked = []
    client.handleRequest = async({uri}) => {
        asked.push(uri.split('/').pop())
        return asked.at(-1) === 'orientation' ? undefined : {value: null}
    }
    await client.homeBtn()
    assert.deepEqual(asked.filter(name => name !== 'activeAppInfo'), ['homescreen', 'orientation'])
})

test('Home on a real iPhone presses the button and also leaves what iOS asks', async(t) => {
    const {client} = await makeGestureClient(t)
    client.osVersion = '26.6.1'
    const steps = []
    let isBroken = false
    client.hardwareButtons.press = async name => {
        steps.push(`press ${name}`)
        if (isBroken) {
            throw new Error('no tunnel')
        }
    }
    client.handleRequest = async({uri}) => {
        steps.push(uri.split('/').pop())
        return {value: {bundleId: 'com.apple.mobilesafari'}}
    }
    await client.homeBtn()
    assert.deepEqual(steps.splice(0), ['press home', 'homescreen'])

    isBroken = true
    await client.homeBtn()
    assert.deepEqual(steps.filter(step => step !== 'activeAppInfo'), ['press home', 'homescreen'])
})

test('a press lasts as long as the finger stayed', async(t) => {
    const {client, requests} = await makeGestureClient(t)
    const press = async heldMs => {
        client.tap({x: 0.5, y: 0.5})
        client.tapStartAt -= heldMs
        await client.touchUp()
        const {uri, body} = requests.pop()
        // The pointer gesture of a tap: /wda/touchAndHold stops the screen for as long as the press lasts.
        assert.equal(uri.split('/').pop(), 'actions')
        assert.equal(isPointerAction(body), true)
        return body.actions[0].actions.find(({type}) => type === 'pause').duration
    }
    assert.equal(await press(120), 50)
    assert.equal(await press(400), 50)
    assert.equal(Math.round(await press(700) / 100), 7, 'opens the menu of an icon')
    assert.equal(Math.round(await press(2200) / 100), 22, 'lets the icons be moved')
    assert.equal(await press(60000), 3000)
})

test('what the user does during a press waits for it and then runs', async(t) => {
    const {client} = await makeGestureClient(t)
    const requests = []
    let finishPress
    client.handleRequest = request => {
        requests.push(request)
        return requests.length === 1
            ? new Promise(resolve => { finishPress = resolve })
            : Promise.resolve({value: null})
    }
    client.tap({x: 0.5, y: 0.5})
    client.tapStartAt -= 1500
    const press = client.touchUp()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(requests.length, 1)
    assert.equal(client.isGestureActive(), true)

    client.tap({x: 0.2, y: 0.8})
    await client.swipe({fromX: 0.2, fromY: 0.8, toX: 0.2, toY: 0.2, duration: 0.12})
    assert.equal(requests.length, 1)

    finishPress({value: null})
    await press
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(requests.length, 2)
    assert.equal(requests[1].body.actions[0].actions.at(-2).type, 'pointerMove')
    assert.equal(client.isGestureActive(), false)
})

test('Home also closes what the Home Screen itself has open', async(t) => {
    const {client} = await makeGestureClient(t)
    client.orientation = 'PORTRAIT'
    let front = 'com.apple.Preferences'
    const steps = []
    client.handleRequest = async({uri, body}) => {
        const command = uri.split('/').pop()
        if (command === 'activeAppInfo') {
            return {value: {bundleId: front}}
        }
        steps.push(body ? `${command} ${body.name}` : command)
        if (command === 'pressButton') {
            front = back.shift()
        }
        return {value: null}
    }
    let back = []
    await client.homeBtn()
    assert.deepEqual(steps.splice(0), ['homescreen'])

    // SpringBoard shows the app switcher and App Library, Spotlight the search.
    const [springBoard, search] = ['com.apple.springboard', 'com.apple.Spotlight']
    for (const [open, ...then] of [[springBoard, springBoard], [springBoard, 'com.apple.Preferences'], [search, springBoard]]) {
        front = open
        back = then
        await client.homeBtn()
        assert.deepEqual(steps.splice(0), ['pressButton home', 'homescreen'])
    }

    // The app switcher was opened over the search.
    front = springBoard
    back = [search, springBoard]
    await client.homeBtn()
    assert.deepEqual(steps, ['pressButton home', 'pressButton home', 'homescreen'])
})

test('takes no service for the app in front', async(t) => {
    const {client} = await makeGestureClient(t)
    const home = 'com.apple.springboard'
    const dock = 'com.apple.DocumentManager.DockFolderViewService'
    const webPage = 'com.apple.SafariViewService'
    let shown = []
    client.handleRequest = async({uri}) => {
        const apps = shown.map(bundleId => ({bundleId}))
        return {value: uri.endsWith('/wda/apps/list') ? apps : apps[0]}
    }

    for (const [apps, front] of [
        [['com.apple.Preferences', home], 'com.apple.Preferences'],
        [[dock, home], home],
        [[webPage, 'com.example.app', home], 'com.example.app'],
        [[webPage], undefined],
        [[], undefined]
    ]) {
        shown = apps
        assert.equal(await client.activeApp(), front)
    }
})

test('uses the clipboard with WebDriverAgent in front and brings the app back', async(t) => {
    const runner = 'com.example.WebDriverAgentRunner.xctrunner'
    const {client} = await makeGestureClient(t, undefined, {wdaRunnerBundleId: runner})
    let front = 'com.apple.Preferences'
    let clipboard = ''
    let refuses = false
    const steps = []
    client.homeBtn = async() => steps.push(front = 'com.apple.springboard')
    client.handleRequest = async({uri, body}) => {
        const command = uri.split('/').pop()
        if (command === 'activeAppInfo') {
            return {value: {bundleId: front}}
        }
        if (command === 'activate') {
            if (refuses) {
                return
            }
            steps.push(front = body.bundleId)
            return {value: null}
        }
        assert.equal(front, runner)
        if (command === 'setPasteboard') {
            clipboard = body.content
            return {value: null}
        }
        return {value: clipboard}
    }

    // The second waits, or it would bring back WebDriverAgent.
    const [, text] = await Promise.all([client.setClipBoard('\u011f \u{1F600}'), client.getClipBoard()])
    assert.equal(text, '\u011f \u{1F600}')
    assert.deepEqual(steps.splice(0), [runner, 'com.apple.Preferences', runner, 'com.apple.Preferences'])

    front = 'com.apple.springboard'
    await client.getClipBoard()
    assert.deepEqual(steps.splice(0), [runner, 'com.apple.springboard'])

    refuses = true
    await assert.rejects(client.setClipBoard('x'), /could not come to the front/)
    assert.equal(front, 'com.apple.springboard')
})

test('a phone is woken and asked for its lock without a session, which only a viewer starts', async(t) => {
    const {client} = await makeGestureClient(t)
    client.sessionId = null
    const requests = []
    let answer
    client.handleRequest = async({method, uri}) => {
        requests.push(`${method} ${new URL(uri).pathname}`)
        return answer
    }
    await client.wake()
    assert.equal(await client.isLocked(), null, 'WebDriverAgent does not answer')
    answer = {value: true}
    assert.equal(await client.isLocked(), true)
    answer = {value: false}
    assert.equal(await client.isLocked(), false)
    assert.deepEqual(requests, ['POST /wda/unlock', ...Array(3).fill('GET /wda/locked')])
})

test('touch is repaired with a new session and without the gesture that never ended', async(t) => {
    const {client, requests} = await makeGestureClient(t)
    client.isSwiping = true
    client.pendingTap = {params: {}, seconds: 0, queuedAt: 0}
    let started = 0
    client.startSession = async() => {
        started += 1
        client.sessionId = 'new-session'
    }
    await client.repair()

    assert.deepEqual(requests.map(({method, uri}) => [method, new URL(uri).pathname]), [['DELETE', '/session/gesture-session']])
    assert.equal(started, 1)
    assert.deepEqual([client.sessionId, client.isSwiping, client.pendingTap], ['new-session', false, null])

    client.startSession = async() => {
        throw new Error('connect ECONNREFUSED')
    }
    await assert.rejects(client.repair(), /did not start a new session/)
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

test('the WDA path wakes a phone for whoever takes it, takes typed text, unlocks and repairs touch', async() => {
    const {default: wdaPlugin} = await import('../lib/units/ios-device/plugins/wda/index.js')
    const {default: wire} = await import('../lib/wire/index.js')
    const {default: wireutil} = await import('../lib/wire/util.js')
    const {Envelope, TransactionDoneMessage} = await import('../lib/wire/wire.js')
    const {EventEmitter} = await import('node:events')
    const sub = new EventEmitter()
    const group = Object.assign(new EventEmitter(), {
        used: false,
        automation: false,
        keepalive() {},
        isAutomation: () => group.automation,
        get: async() => {
            if (!group.used) {
                throw new Error('no group')
            }
        }
    })
    const options = {serial: 'iphone', deviceName: 'iPhone'}
    const calls = []
    const answers = []
    const push = {send: ([channel, data]) => {
        if (channel === 'tx.1') {
            answers.push(TransactionDoneMessage.fromBinary(Envelope.fromBinary(data).message.value).success)
        }
    }}
    const wda = await wdaPlugin.invoke(options, push, sub, {
        wake: () => calls.push(['wake']),
        typeKey: ({value}) => calls.push(['key', ...value]),
        typeText: text => calls.push(['text', text]),
        setLocked: locked => calls.push(['locked', locked]),
        repair: async() => calls.push(['repair'])
    }, group)
    await wda.connect()
    const send = async message => {
        sub.emit('message', 'solo', wireutil.transaction('tx.1', message))
        await new Promise(resolve => setTimeout(resolve, 10))
        return calls.splice(0)
    }

    group.emit('join')
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.deepEqual(calls, [], 'the page that opens with this starts its session first')
    await new Promise(resolve => setTimeout(resolve, 600))
    assert.deepEqual(calls.splice(0), [['wake']])
    // The word, and not the Tab key.
    assert.deepEqual(await send(new wire.TypeMessage('tab')), [['text', 'tab']])
    assert.deepEqual(await send(new wire.KeyDownMessage('tab')), [['key', '\t']])
    assert.deepEqual(await send(new wire.UnlockDeviceMessage()), [['locked', false]])

    assert.deepEqual(await send(new wire.ProbeMessage()), [])
    assert.deepEqual(answers, [])
    group.used = true
    assert.deepEqual(await send(new wire.ProbeMessage()), [['repair']])
    options.automating = true
    assert.deepEqual(await send(new wire.ProbeMessage()), [])
    options.automating = false
    group.automation = true
    assert.deepEqual(await send(new wire.ProbeMessage()), [])
    assert.deepEqual(answers, [true, false, false])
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
    const client = await wdaClientPlugin.invoke(options, {}, {send() {}}, {extendedInfo: {}, reportSize() {}})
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
