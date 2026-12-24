import assert from 'node:assert/strict'
import {Duplex, PassThrough} from 'node:stream'
import test from 'node:test'
import service from '../lib/units/device/plugins/service.js'
import {createPendingRequests} from '../lib/units/device/plugins/util/pending-requests.js'
import {loadServiceWire} from '../lib/units/device/resources/service-wire.js'
import lifecycle from '../lib/util/lifecycle.js'
import * as pathutil from '../lib/util/pathutil.cjs'
import {DelimitedStream} from '../lib/wire/messagestream.js'
import {WireRouter} from '../lib/wire/router.js'
import wireutil from '../lib/wire/util.js'
import {PhysicalIdentifyMessage} from '../lib/wire/wire.js'

test('every request gets its own answer, and an answer to no request is left out', async() => {
    const requests = createPendingRequests()
    const [first, second] = [requests.add(1), requests.add(2)]
    requests.answer(2, 'two')
    requests.answer(3, 'three')
    requests.answer(1, 'one')
    requests.answer(1, 'again')
    assert.deepEqual(await Promise.all([first, second]), ['one', 'two'])
})

test('a request without an answer fails, and the others go on', async t => {
    t.mock.timers.enable({apis: ['setTimeout']})
    const requests = createPendingRequests()
    const unanswered = requests.add(1)
    t.mock.timers.tick(29_000)
    const later = requests.add(2)
    t.mock.timers.tick(1000)
    await assert.rejects(unanswered, /did not answer/)

    requests.answer(1, 'too late')
    requests.answer(2, 'in time')
    assert.equal(await later, 'in time')
})

test('when the connection ends, nobody waits for its answers any longer', async() => {
    const requests = createPendingRequests()
    const lost = requests.add(1)
    requests.failAll(new Error('The connection has ended'))
    await assert.rejects(lost, /The connection has ended/)

    const next = requests.add(1)
    requests.answer(1, 'on the new connection')
    assert.equal(await next, 'on the new connection')
})

/**
 * The plugin with a phone on which the agent and the app start at once. It keeps what they are sent, and their
 * answers are up to the test. `pass` lets time go by.
 */
const startPlugin = async(t, {waitForApp = async() => {}, onOpen = () => {}} = {}) => {
    const apk = {
        wire: loadServiceWire(pathutil.vendor('STFService/wire.proto')),
        path: '', main: '', startIntent: {action: '', component: ''}
    }
    const opened = {agent: [], app: []}
    const commands = []
    apk.selectKeyboard = async() => commands.push('keyboard')
    const router = new WireRouter()
    const connect = kind => {
        const requests = []
        const reader = new DelimitedStream().on('data', data => requests.push(apk.wire.Envelope.decode(data)))
        const socket = new Duplex({read() {}, write: (chunk, encoding, done) => reader.write(chunk, encoding, done)})
        opened[kind].push(Object.assign(socket, {requests}))
        onOpen(kind, socket)
        return socket
    }
    const turn = async(times = 10) => {
        for (let i = 0; i < times; i++) {
            await new Promise(setImmediate)
        }
    }
    const pass = async ms => {
        for (let passed = 0; passed < ms; passed += 500) {
            t.mock.timers.tick(500)
            await turn()
        }
    }

    t.mock.timers.enable({apis: ['setTimeout']})
    let plugin
    service.invoke({serial: 'phone'}, {
        getDevice: () => ({shell: async() => new PassThrough().end(), execOut: async() => ''})
    }, router, {send() {}}, {level: 34}, apk, {
        killProcsByComm: async() => {}, ensureUnusedLocalSocket: async() => {},
        executeShellCommand: async command => commands.push(command),
        waitForLocalSocket: async name => {
            if (name.includes('agent')) {
                return connect('agent')
            }
            await waitForApp()
            return connect('app')
        }
    }, {tv: false}).then(started => {
        plugin = started
    })
    while (!plugin) {
        await pass(500)
    }
    await pass(3000)
    return {plugin, apk, router, opened, commands, turn, pass}
}

/** What a connection does whose other end is gone. */
const end = socket => {
    socket.push(null)
    socket.read(0)
}
const isOpen = socket => !socket.readableEnded

test('commands to the app fail when its connection ends, and while it starts again', async t => {
    let isAppThere = true
    const {plugin, router, opened, turn, pass} = await startPlugin(t, {
        waitForApp: async() => {
            while (!isAppThere) await new Promise(setImmediate)
        }
    })

    const unanswered = plugin.acquireWakeLock()
    // Nobody waits for this one: its failure must not end the worker.
    router.handler()('solo', wireutil.pack(PhysicalIdentifyMessage, {}))
    isAppThere = false
    end(opened.app[0])
    await assert.rejects(unanswered, /connection .* has ended/)
    await assert.rejects(plugin.acquireWakeLock(), /is starting again/)

    isAppThere = true
    await pass(6000)
    const next = plugin.acquireWakeLock()
    await turn()
    t.mock.timers.tick(30_000)
    await assert.rejects(next, /did not answer/)
})

test('the agent and the app are opened again, whichever connection ends first', async t => {
    for (const [first, second] of [['agent', 'app'], ['app', 'agent']]) {
        const {opened, turn, pass} = await startPlugin(t)
        assert.deepEqual([opened.agent.length, opened.app.length], [1, 1])
        end(opened[first][0])
        await turn(1)
        end(opened[second][0])
        await pass(10_000)
        assert.deepEqual([isOpen(opened.agent.at(-1)), isOpen(opened.app.at(-1))], [true, true], `${first} first`)
        assert.equal(opened.app.length, 2)
        t.mock.timers.reset()
    }
})

test('the agent alone is opened again without the app', async t => {
    const {opened, pass} = await startPlugin(t)
    end(opened.agent[0])
    await pass(10_000)
    assert.deepEqual([opened.agent.length, opened.app.length], [2, 1])
    assert.ok(isOpen(opened.agent[1]))
})

test('a new agent that ends right away is started once more, and the app after it', async t => {
    let failures = 0
    const {opened, pass} = await startPlugin(t, {
        onOpen: (kind, socket) => {
            if (kind === 'agent' && failures > 0) {
                failures--
                setImmediate(end, socket)
            }
        }
    })
    failures = 2
    end(opened.app[0])
    await pass(20_000)
    assert.deepEqual([opened.agent.length, opened.app.length], [4, 2])
    assert.deepEqual([isOpen(opened.agent[3]), isOpen(opened.app[1])], [true, true])
})

test('the worker ends when the agent never stays', async t => {
    const fatal = t.mock.method(lifecycle, 'fatal', () => {})
    let isBroken = false
    const {opened, pass} = await startPlugin(t, {
        onOpen: (kind, socket) => isBroken && kind === 'agent' && setImmediate(end, socket)
    })
    isBroken = true
    end(opened.agent[0])
    await pass(60_000)
    assert.equal(fatal.mock.callCount(), 1)
    assert.ok(opened.agent.length < 10, `${opened.agent.length} agents`)
})

test('a phone in use stays on and keeps its keyboard when the app has to start again', async t => {
    const {plugin, apk, opened, commands, turn, pass} = await startPlugin(t)
    const {SET_WAKE_LOCK} = apk.wire.MessageType
    const wakeLocks = socket => socket.requests.filter(({type}) => type === SET_WAKE_LOCK)
        .map(({message}) => apk.wire.SetWakeLockRequest.decode(message).enabled)
    // At the start of the worker nobody uses the phone: there its screen goes off.
    assert.equal(commands.filter(command => command === 'input keyevent 26').length, 1)

    plugin.acquireWakeLock().catch(() => {})
    await turn()
    assert.deepEqual(wakeLocks(opened.app[0]), [true])
    end(opened.app[0])
    await pass(10_000)
    assert.deepEqual(wakeLocks(opened.app[1]), [true])
    assert.deepEqual(commands.slice(commands.indexOf('input keyevent 26') + 1), ['keyboard'])

    plugin.releaseWakeLock().catch(() => {})
    await turn()
    end(opened.app[1])
    await pass(10_000)
    assert.deepEqual(wakeLocks(opened.app[2]), [])
    assert.equal(commands.at(-1), 'keyboard')
    assert.equal(commands.filter(command => command === 'keyboard').length, 1)
})
