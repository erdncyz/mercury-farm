import assert from 'node:assert/strict'
import {EventEmitter, once} from 'node:events'
import {globSync, readFileSync} from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import {PassThrough} from 'node:stream'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {AdbFailError} from '@u4/adbkit'
import ts from 'typescript'
import db from '../lib/db/index.js'
import clipboard from '../lib/units/device/plugins/clipboard.js'
import service from '../lib/units/device/plugins/service.js'
import wifi from '../lib/units/device/plugins/wifi.js'
import filesystem from '../lib/units/ios-device/plugins/filesystem.js'
import wdaClient from '../lib/units/ios-device/plugins/wda/client.js'
import wda from '../lib/units/ios-device/plugins/wda/index.js'
import {Ecp} from '../lib/units/tv-device/support/ecp.js'
import vncLogger from '../lib/units/vnc-device/plugins/logger.js'
import devutil from '../lib/util/devutil.js'
import logger from '../lib/util/logger.js'
import {Any} from '../lib/wire/google/protobuf/any.js'
import {WireRouter} from '../lib/wire/router.js'
import wireutil from '../lib/wire/util.js'
import {
    DeviceLogMessage, Envelope, FileSystemGetMessage, KeyDownMessage, PasteMessage, TypeMessage, WifiSetEnabledMessage
} from '../lib/wire/wire.js'
import {useSimulatorHome} from './fakes/simulator.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const entries = []
logger.on('entry', entry => entries.push(entry))
test.beforeEach(() => entries.splice(0))

const isLogged = async text => {
    for (let wait = 0; wait < 400 && !entries.some(({message}) => message.includes(text)); wait++) {
        await new Promise(resolve => setTimeout(resolve, 5))
    }
    return entries.find(({message}) => message.includes(text)) ?? assert.fail(`not logged: ${text}`)
}

const listen = async(t, handle) => {
    const server = http.createServer(handle).listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => {
        server.close()
        server.closeAllConnections()
    })
    return server.address().port
}

// The logger leaves out a value without a place in the text, and nothing else shows that it did.
test('no log line leaves out what it was given', () => {
    const levels = 'debug|verbose|info|important|warn|error|fatal'
    // Of the console, the logger takes over only log and error.
    const isLog = new RegExp(`(^|[.#])(log|logger|l)\\??\\.(${levels})$|^console\\.(log|error)$`)
    const wrong = []
    let lines = 0
    for (const file of globSync('lib/**/*.js', {cwd: root})) {
        const source = ts.createSourceFile(file, readFileSync(root + file, 'utf8'), ts.ScriptTarget.Latest, true)
        const visit = node => {
            const called = ts.isCallExpression(node) ? node.expression.getText() : ''
            const isShared = /\binternalError$/.test(called)
            if (isShared || isLog.test(called)) {
                const [text, ...values] = node.arguments.map(argument => argument.getText())
                const places = text.match(/%[sdi]/g)?.length ?? 0
                // An error may follow its own message, for its stack.
                const isStack = values.slice(0, -1).some(value => value.replace('?', '').includes(`${values.at(-1)}.message`))
                // A `format` has its places where it comes from.
                if (isShared ? node.arguments.length !== 3 : text !== 'format' && values.length - isStack > places) {
                    wrong.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.getText()}`)
                }
                lines++
            }
            ts.forEachChild(node, visit)
        }
        visit(source)
    }
    assert.ok(lines > 900, `only ${lines} log lines found`)
    assert.deepEqual(wrong, [])
})

test('what fails on a device is in the log with its reason and its stack', async() => {
    const router = new WireRouter()
    await wifi.invoke({serial: 'phone-1'}, {
        setWifiEnabled: async() => {
            throw new Error('Unable to set Wifi')
        }
    }, router, {send() {}})
    router.handler()('channel', wireutil.pack(WifiSetEnabledMessage, {enabled: true}))

    const entry = await isLogged('Setting Wifi enabled failed')
    assert.equal(entry.message, 'Setting Wifi enabled failed: Error: Unable to set Wifi')
    assert.match(entry.origin, /^lib\/units\/device\/plugins\/wifi\.js:\d+$/)
    assert.match(entry.details, /^Error: Unable to set Wifi\n +at .*test\/log-lines\.test\.js/)
})

test('a VNC device passes on where a problem was logged and its stack', async() => {
    const sent = []
    await vncLogger.invoke({serial: 'vnc-1'}, {send: ([, data]) => sent.push(Any.unpack(Envelope.fromBinary(data).message, DeviceLogMessage))})
    logger.createLogger('vnc').error('No picture: %s', new Error('refused'))
    const {serial, message, origin, details} = sent.at(-1)
    assert.deepEqual([serial, message], ['vnc-1', 'No picture: Error: refused'])
    assert.match(origin, /^test\/log-lines\.test\.js:\d+$/)
    assert.match(details, /^Error: refused\n +at /)
})

test('a file fetched from a simulator leaves no error in the log', async t => {
    await useSimulatorHome(t, 'iphone-1')

    const router = new WireRouter()
    const {promise: answered, resolve: send} = Promise.withResolvers()
    await filesystem.invoke({serial: 'iphone-1', isSimulator: true}, router, {send}, {
        store: async(type, stream) => {
            assert.equal(String(Buffer.concat(await stream.toArray())), 'photo\n')
            return {href: '/s/blob/1/photo.jpg'}
        }
    })
    router.handler()('channel', wireutil.pack(FileSystemGetMessage, {file: '/media/photo.jpg', jwt: 'x'}))
    const [, answer] = await answered
    assert.match(Buffer.from(answer).toString(), /photo\.jpg/)
    assert.deepEqual(entries.filter(({priority}) => priority >= logger.Level.WARNING).map(({message}) => message), [])
})

test('what is typed or pasted on an iPhone stays out of the log', async t => {
    const bodies = []
    const wdaPort = await listen(t, async(request, response) => {
        bodies.push(request.method + request.url + String(Buffer.concat(await request.toArray())))
        response.setHeader('Content-Type', 'application/json')
        response.end('{"value": null}')
    })
    t.mock.method(db, 'connect', async() => {})
    const socket = t.mock.method(net.Socket.prototype, 'connect', function() {
        return this
    })
    const options = {serial: 'iphone-1', wdaHost: '127.0.0.1', wdaPort, mjpegPort: 1}
    const push = {send() {}}
    const client = await wdaClient.invoke(options, {}, push, {})
    socket.mock.restore()
    client.sessionId = 'session-1'
    client.typeKeyDelay = 1

    const sub = new EventEmitter()
    await (await wda.invoke(options, push, sub, client, Object.assign(new EventEmitter(), {keepalive() {}}))).connect()
    const {length} = entries
    sub.emit('message', 'solo', wireutil.pack(TypeMessage, {text: 'hunter2'}))
    await isLogged(`POST http://127.0.0.1:${wdaPort}/session/session-1/actions`)
    sub.emit('message', 'solo', wireutil.pack(KeyDownMessage, {key: 'ß'}))
    await options.wdaClipboard.set('swordfish')
    await isLogged(`POST http://127.0.0.1:${wdaPort}/session/session-1/wda/setPasteboard`)

    // WebDriverAgent takes one letter at a time.
    const typed = [...bodies.join('\n').matchAll(/"keyDown","value":"(.)"/g)].map(([, letter]) => letter).join('')
    assert.equal(typed, 'hunter2ß')
    const pasted = Buffer.from('swordfish').toString('base64')
    assert.match(bodies.join('\n'), new RegExp(pasted))
    const log = entries.slice(length).map(({message}) => message).join('\n')
    assert.doesNotMatch(log, new RegExp(`keyDown|hunter2|ß|swordfish|${pasted}`))
})

test('what is typed or pasted on an Android device stays out of the log', async t => {
    const commands = []
    let refused = false
    const adb = {getDevice: () => ({
        shell: async() => new PassThrough().end(),
        execOut: async command => {
            commands.push(command)
            if (refused) {
                throw new AdbFailError('closed', `exec:${command}`)
            }
            return 'Broadcast completed: result=0'
        }
    })}
    const options = {serial: 'phone-1'}
    const push = {send() {}}
    const router = new WireRouter()
    const util = Object.assign(await devutil.invoke(options, {}, adb), {
        killProcsByComm: async() => {},
        ensureUnusedLocalSocket: async() => {},
        waitForLocalSocket: async() => new PassThrough()
    })
    const apk = {wire: {}, path: '', main: '', startIntent: {action: '', component: ''}}
    t.mock.timers.enable({apis: ['setTimeout']})
    let ready = false
    const started = service.invoke(options, adb, router, push, {level: 34}, apk, util, {tv: false}).then(() => (ready = true))
    while (!ready) {
        t.mock.timers.tick(3000)
        await new Promise(setImmediate)
    }
    await started
    t.mock.timers.reset()
    await clipboard.invoke(options, router, push, {paste: async() => {}})
    const receive = (type, message) => router.handler()('solo', wireutil.pack(type, message))

    receive(TypeMessage, {text: 'hunter2'})
    while (!commands.some(command => command.includes('hunter2'))) {
        await new Promise(setImmediate)
    }
    refused = true
    receive(TypeMessage, {text: 'swordfish'})
    assert.equal((await isLogged('Could not type')).message, "Could not type the text: Failure: 'closed'")
    receive(PasteMessage, {text: 'hunter2'})
    await isLogged('Pasting')
    assert.doesNotMatch(entries.map(({message, details}) => message + details).join('\n'), /hunter2|swordfish/)
})

test('a letter that a Roku refuses stays out of the log', async t => {
    const port = await listen(t, (request, response) => response.writeHead(500).end())
    await assert.rejects(new Ecp({host: '127.0.0.1', port}).type('ß'), {message: 'The Roku answered "keypress/Lit_" with HTTP 500'})
})

test('a note of Node.js for developers is no error of the farm', () => {
    console.error('(node:1) [DEP0060] DeprecationWarning: The `util._extend` API is deprecated.')
    console.error('(node:1) MaxListenersExceededWarning: Possible EventEmitter memory leak detected.')
    console.error('The page could not be saved')

    const {DEBUG, WARNING, ERROR} = logger.Level
    assert.deepEqual(entries.map(({priority}) => priority), [DEBUG, WARNING, ERROR])
})
