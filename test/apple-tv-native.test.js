import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {EventEmitter} from 'node:events'
import {chmod, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {setImmediate, setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {keystrokes, layoutOf, readKeyboard} from '../lib/units/ios-device/plugins/native/keyboard-layout.js'
import {TvControl} from '../lib/units/ios-device/plugins/native/tv-control.js'
import {TvDevice} from '../lib/units/ios-device/plugins/native/tv-device.js'
import NativeCaptureProcess from '../lib/units/ios-device/plugins/screen/native-capture-process.js'
import IosNativeH264Capture from '../lib/units/ios-device/plugins/screen/native-h264-capture.js'
import {mountDeveloperImage} from '../lib/units/ios-device/plugins/util/apple-tv.js'

const TV = '00008110-000A1C2E3F45801E'
const run = promisify(execFile)

// a, Shift+a and Option+Shift+a as 4, S4 and SO4
const keys = (text, layout) => keystrokes(text, layout)
    .map(({usage, modifiers}) => modifiers.map(m => ({0xE1: 'S', 0xE2: 'O'})[m]).join('') + usage).join(' ')

test('text becomes the keys that carry it on the keyboard of the TV', () => {
    assert.equal(keys('Ab1 !', 'us'), 'S4 5 30 44 S30')
    assert.equal(keys('Ab1 !', 'tr'), 'S4 5 30 44 S30')
    // The same key is i on one keyboard and the dotless i on the other.
    assert.equal(keys('iI', 'us'), '12 S12')
    assert.equal(keys('iI\u0131\u0130', 'tr'), '52 S12 12 S52')
    assert.equal(keys('@#/', 'us'), 'S31 S32 56')
    assert.equal(keys('@#/', 'tr'), 'O20 O32 S36')
    assert.equal(keys('a\r\nb\tc\b', 'us'), '4 40 5 43 6 42')
})

test('accents are typed as their own key before the letter, however the text spells them', () => {
    assert.equal(keys('\u00e9', 'us'), 'O8 8')
    assert.equal(keys('e\u0301', 'us'), 'O8 8')
    assert.equal(keys('\u00dc', 'us'), 'O24 S24')
    assert.equal(keys('\u00dc', 'tr'), 'S48')
    assert.equal(keys('\u00e2', 'tr'), 'S32 4')
    assert.equal(keys('`', 'us'), '53')
    assert.equal(keys('`', 'tr'), 'O49 44')
})

test('text the keyboard cannot type is refused as a whole, naming the characters', () => {
    assert.throws(() => keystrokes('Yağmur şşş', 'us'), /US keyboard of this Apple TV cannot type: ğ ş$/)
    assert.throws(() => keystrokes('ok \u{1F600}', 'tr'), /TR keyboard .*\u{1F600}/u)
    // An accent key before this letter would leave the accent standing alone.
    assert.throws(() => keystrokes('\u1e87', 'us'), /cannot type/)
})

test('the layout follows the keyboard language of the TV', () => {
    assert.equal(layoutOf('tr_TR@sw=Turkish-Q;hw=Automatic'), 'tr')
    assert.equal(layoutOf('tr'), 'tr')
    assert.equal(layoutOf('en_GB'), 'us')
    assert.equal(layoutOf('de_DE'), null)
    assert.equal(layoutOf('undefined'), null)
    assert.equal(layoutOf(''), null)
})

test('a device on which nobody has changed the keyboards types with that of its language', async() => {
    const read = async(settings, lost) => {
        const asked = []
        const keyboard = await readKeyboard({
            getValue: async key => {
                asked.push(key)
                if (!settings[key]) {
                    throw new Error(lost || `Lockdown GetValue failed for key "${key}": MissingValue`)
                }
                return settings[key]
            },
            close: () => asked.push('closed')
        }).catch(error => error.message)
        return [keyboard, ...asked]
    }
    assert.deepEqual(await read({Keyboard: 'en_US@sw=QWERTY', Language: 'tr-TR'}), ['en_US@sw=QWERTY', 'Keyboard', 'closed'])
    assert.deepEqual(await read({Language: 'tr-TR'}), ['tr-TR', 'Keyboard', 'Language', 'closed'])
    assert.equal(layoutOf('tr-TR'), 'tr')
    assert.equal(layoutOf('en-TR'), 'us')
    // A phone that is gone gives no second answer either.
    assert.deepEqual(await read({Language: 'tr-TR'}, 'timeout'), ['timeout', 'Keyboard', 'closed'])
})

// Stands in for appium-ios-remotexpc: records what reaches the TV, one list per connection.
function fakeLibrary({language = 'en_US', start = () => {}, stuckAfter = Infinity} = {}) {
    const connections = []
    const load = async() => ({
        Services: {
            startHidIndigoService: async serial => {
                await start(serial, connections.length)
                const sent = []
                const service = {
                    sent,
                    transport: null,
                    closed: false,
                    async send({messageType, featureIdentifier, payload}) {
                        service.transport ??= {isConnected: true, sendQueue: []}
                        if (service.fails) {
                            throw new Error('write EPIPE')
                        }
                        if (sent.length >= stuckAfter) {
                            service.transport.sendQueue.push('waiting')
                            return
                        }
                        const {usagePage = 7n, usageCode, state} = payload
                        assert.equal(messageType, usagePage === 7n ? 'IndigoKeyboardButtonEvent' : 'IndigoButtonEvent')
                        assert.match(featureIdentifier, usagePage === 7n ? /\.hid\.keyboard$/ : /\.hid\.button$/)
                        sent.push(`${usagePage}:${usageCode} ${state === 1n ? 'down' : 'up'}`)
                    },
                    close: async() => {
                        service.closed = true
                    }
                }
                connections.push(service)
                return service
            }
        },
        createLockdownServiceForTunnel: async() => ({
            async getValue(key, domain) {
                assert.deepEqual([key, domain], ['Keyboard', 'com.apple.international'])
                if (language instanceof Error) {
                    throw language
                }
                return language
            },
            close() {}
        })
    })
    return {connections, load}
}

const HELLO = ['7:225 up', '7:226 up']
const device = (library, options = {}) => new TvDevice(TV, {
    load: library.load, mount: async() => {}, keyboard: '', warmupMs: 0, keyGapMs: 0, ...options
})

test('one connection serves every key and is replaced once it is broken', async() => {
    const library = fakeLibrary()
    const tv = device(library)
    await tv.press([1, 0x8C], 'down')
    await tv.press([1, 0x8C], 'up')
    assert.deepEqual(library.connections.map(c => c.sent), [[...HELLO, '1:140 down', '1:140 up']])

    library.connections[0].transport.isConnected = false
    await tv.press([12, 0x40], 'down')
    assert.equal(library.connections[0].closed, true)
    assert.deepEqual(library.connections[1].sent, [...HELLO, '12:64 down'])

    library.connections[1].fails = true
    await assert.rejects(tv.press([12, 0x40], 'up'), /EPIPE/)
    await tv.press([12, 0x40], 'up')
    assert.deepEqual(library.connections[2].sent, [...HELLO, '12:64 up'])
    tv.close()
    await setImmediate()
    assert.equal(library.connections[2].closed, true)
})

test('a key the TV has no room for goes out on a new connection', async() => {
    const library = fakeLibrary({stuckAfter: 4})
    const tv = device(library)
    await tv.type(keystrokes('abc', 'us'))
    assert.deepEqual(library.connections.map(c => c.sent.slice(2)), [
        ['7:4 down', '7:4 up'], ['7:5 down', '7:5 up'], ['7:6 down', '7:6 up']
    ])
})

test('a modifier stays down between two characters that need it', async() => {
    const library = fakeLibrary()
    await device(library).type(keystrokes('ABc', 'us'))
    assert.deepEqual(library.connections[0].sent.slice(2), [
        '7:225 down', '7:4 down', '7:4 up', '7:5 down', '7:5 up', '7:225 up', '7:6 down', '7:6 up'
    ])
})

test('the keyboard is read from the TV unless the settings name one', async() => {
    const layout = (language, keyboard = '') => device(fakeLibrary({language}), {keyboard}).layout()
    assert.equal(await layout('tr_TR'), 'tr')
    assert.equal(await layout('en_US'), 'us')
    assert.equal(await layout('de_DE'), 'us')
    assert.equal(await layout(new Error('denied')), 'us')
    assert.equal(await layout(new Error('denied'), ' TR '), 'tr')
})

test('a TV that lost the developer image gets it back, and one without a tunnel is explained', async() => {
    const noService = () => Object.assign(new Error('Service com.apple.x not found in tunnel catalog for TV'),
        {code: 'ERR_TUNNEL_AVAILABILITY'})
    const events = []
    const library = fakeLibrary({
        start: () => {
            events.push('start')
            if (!events.includes('mount')) {
                throw noService()
            }
        }
    })
    await device(library, {mount: async udid => events.push('mount') && assert.equal(udid, TV)}).open()
    assert.deepEqual(events, ['start', 'mount', 'start'])

    const noTunnel = fakeLibrary({
        start: () => {
            throw Object.assign(new Error('No tunnel found for device'), {code: 'ERR_TUNNEL_AVAILABILITY'})
        }
    })
    const tv = device(noTunnel)
    await assert.rejects(tv.open(), /mercury ios-tunnel pair-tv.*No tunnel found/)
    // The next key tries again instead of failing with the old answer.
    await assert.rejects(tv.press([1, 0x89], 'down'), /pair-tv/)

    await assert.rejects(mountDeveloperImage(TV, async() => {
        throw Object.assign(new Error('Command failed: xcrun'), {stderr: 'ERROR: Developer Mode is disabled.\n  more\n'})
    }), /developer image .*: ERROR: Developer Mode is disabled\.$/)
})

function remote({automated = false} = {}) {
    const sent = []
    const nativeDevice = {
        press: async([page, usage], state) => sent.push(`${page}:${usage} ${state}`),
        open: async() => sent.push('open'),
        layout: async() => 'us',
        type: async(strokes, wanted) => {
            for (const {usage} of strokes) {
                if (!wanted()) {
                    return
                }
                sent.push(usage)
                await delay(1)
            }
        },
        prepare: async() => sent.push('prepare'),
        close: () => sent.push('close')
    }
    const group = Object.assign(new EventEmitter(), {isAutomation: () => automated, get: async() => ({}), keepalive() {}})
    const control = new TvControl({serial: TV, nativeDevice}, group)
    return {control, sent, input: action => control.enqueue(action)}
}

test('a button is pressed and released; a key of the keyboard stays down as long as it is held', async() => {
    const {control, sent, input} = remote()
    await input(() => control.press('home'))
    assert.deepEqual(sent.splice(0), ['12:64 down', '12:64 up'])

    await input(() => control.keyDown('dpad_down'))
    await input(() => control.keyDown('dpad_down'))
    await input(() => control.keyDown('caps_lock'))
    assert.deepEqual(sent.splice(0), ['1:141 down'])
    await input(() => control.keyUp('dpad_down'))
    await input(() => control.keyUp('dpad_down'))
    await input(() => control.keyUp('caps_lock'))
    assert.deepEqual(sent.splice(0), ['1:141 up'])

    await assert.rejects(input(() => control.press('volume_up')), /no "volume_up" button/)
})

test('Enter confirms text while OK selects', async() => {
    const {control, sent, input} = remote()
    await input(() => control.press('enter'))
    await input(() => control.press('dpad_center'))
    assert.deepEqual(sent, ['7:40 down', '7:40 up', '1:137 down', '1:137 up'])
})

test('a key whose release never arrives is let go', async t => {
    t.mock.timers.enable({apis: ['setTimeout']})
    const {control, sent, input} = remote()
    await input(() => control.keyDown('dpad_right'))
    t.mock.timers.tick(9000)
    // The browser still reports it, so it is really held.
    await input(() => control.keyDown('dpad_right'))
    t.mock.timers.tick(9000)
    await control.tail
    assert.deepEqual(sent, ['1:138 down'])
    t.mock.timers.tick(1000)
    await setImmediate()
    await control.tail
    assert.deepEqual(sent, ['1:138 down', '1:138 up'])
})

test('a click on the picture holds the button of that side until it ends', async() => {
    const {control, sent} = remote()
    await control.sample('down', {contact: 0, x: 0.95, y: 0.5})
    await control.sample('move', {contact: 0, x: 0.1, y: 0.5})
    await control.sample('down', {contact: 1, x: 0.1, y: 0.5})
    assert.deepEqual(sent.splice(0), ['1:138 down'])
    await control.sample('up', {contact: 0})
    assert.deepEqual(sent.splice(0), ['1:138 up'])
    await control.sample('down', {contact: 0, x: 0.5, y: 0.5})
    await control.sample('up', {contact: 0})
    assert.deepEqual(sent, ['1:137 down', '1:137 up'])
    await assert.rejects(control.sample('down', {contact: 0, x: 2, y: 0.5}), /Invalid touch position/)
})

test('the end of a session releases what is held and stops the typing', async() => {
    const {control, sent, input} = remote()
    await input(() => control.keyDown('del'))
    const typing = input(() => control.type('a'.repeat(500)))
    await delay(30)
    await control.release()
    await typing
    assert.equal(sent[0], '7:42 down')
    assert.equal(sent.at(-1), '7:42 up')
    assert.ok(sent.length < 200, `${sent.length} events`)
    await control.release({close: true})
    assert.equal(sent.at(-1), 'close')
})

test('a key that could not be released does not count as held in the next session', async() => {
    const {control, sent, input} = remote()
    await input(() => control.keyDown('dpad_up'))
    await input(() => control.keyDown('dpad_left'))
    const {press} = control.device
    control.device.press = async() => {
        throw new Error('write EPIPE')
    }
    await control.release()
    assert.equal(sent.at(-1), 'close')
    control.device.press = press
    sent.length = 0
    await input(() => control.keyDown('dpad_left'))
    assert.deepEqual(sent, ['1:139 down'])
    await control.release()
})

test('the clipboard of an Apple TV is its text field', async() => {
    const {control, sent, input} = remote()
    await input(() => control.clipboard('ab'))
    assert.deepEqual(sent, [4, 5])
    await assert.rejects(input(() => control.clipboard()), /no clipboard/)
})

test('automation keeps the remote away from the TV', async() => {
    const {control, sent, input} = remote({automated: true})
    await control.warm()
    await assert.rejects(input(() => control.press('home')), /Automation/)
    assert.deepEqual(sent, [])
})

test('apps and links are opened with devicectl, and a link that takes long does not block the remote', async t => {
    const bin = await mkdtemp(join(tmpdir(), 'mercury-tv-'))
    const {PATH} = process.env
    t.after(async() => {
        process.env.PATH = PATH
        await rm(bin, {recursive: true, force: true})
    })
    process.env.PATH = `${bin}:${PATH}`
    const calls = join(bin, 'calls')
    await writeFile(join(bin, 'xcrun'), `#!/bin/sh\necho "$@" >> '${calls}'\ncase "$*" in *openURL*) sleep 1; exit 1;; esac\n`)
    await chmod(join(bin, 'xcrun'), 0o755)

    const {control, sent, input} = remote()
    await input(() => control.keyDown('dpad_up'))
    await input(() => control.press('settings'))
    const from = Date.now()
    await input(() => control.openUrl('myapp://show?id=1 2'))
    await input(() => control.press('back'))
    assert.ok(Date.now() - from < 900)
    assert.deepEqual(sent, ['1:140 down', '1:140 up', '1:134 down', '1:134 up'])
    await assert.rejects(input(() => control.openUrl('--help')), /Invalid URL/)
    await delay(200)
    assert.deepEqual((await readFile(calls, 'utf8')).trim().split('\n'), [
        `devicectl device process launch --device ${TV} com.apple.TVSettings`,
        `devicectl device process openURL --device ${TV} myapp://show?id=1%202`
    ])
})

test('the native worker offers a remote and hears when a key goes up', async() => {
    const {default: native} = await import('../lib/units/ios-device/plugins/native/index.js')
    const {default: wireutil} = await import('../lib/wire/util.js')
    const wire = await import('../lib/wire/wire.js')
    const {control, sent} = remote()
    const handlers = new Map()
    const router = {on: (type, handler) => handlers.set(type, handler)}
    const packed = []
    const pack = wireutil.pack
    wireutil.pack = (type, message) => packed.push([type, message]) && Buffer.alloc(0)
    try {
        const options = {serial: TV, tv: true, nativeDevice: control.device}
        await native.invoke(options, {send() {}}, router, control.group)
        await setImmediate()
        assert.deepEqual(sent.splice(0), ['prepare'])
        assert.equal(packed.find(([type]) => type === wire.CapabilitiesMessage)[1].tv, true)
        handlers.get(wire.KeyDownMessage)('channel', {key: 'dpad_left'})
        await options.control.tail
        assert.deepEqual(sent.splice(0), ['1:139 down'])
        handlers.get(wire.KeyUpMessage)('channel', {key: 'dpad_left'})
        await options.control.tail
        assert.deepEqual(sent.splice(0), ['1:139 up'])
    }
    finally {
        wireutil.pack = pack
    }
})

test('the screen of a TV needs the developer image and names the way to its tunnel', async() => {
    const start = async() => {
        throw Object.assign(new Error('No tunnel found for device'), {code: 'ERR_TUNNEL_AVAILABILITY'})
    }
    const loadModules = async() => ({Services: {startDisplayService: start}})
    let asked = 0
    const withDeveloperImage = (udid, begin) => {
        asked += 1
        return begin()
    }
    const capture = new IosNativeH264Capture({serial: TV, tv: true}, {loadModules, withDeveloperImage})
    await assert.rejects(capture.start(), /mercury ios-tunnel pair-tv/)
    assert.equal(asked, 1)
    await assert.rejects(new IosNativeH264Capture({serial: 'iphone'}, {loadModules, withDeveloperImage}).start(),
        /mercury ios-tunnel install/)
    assert.equal(asked, 1)

    let received
    const child = Object.assign(new EventEmitter(), {
        connected: false, exitCode: 0, send(options) {
            received = options
            this.emit('message', {type: 'ready', info: {}})
        }
    })
    await new NativeCaptureProcess({serial: TV, tv: true}, () => child).start()
    assert.equal(received.tv, true)
})

// The library's own code against a local TV: what TvDevice relies on is partly undocumented.
const REAL_LIBRARY = `
    import net from 'node:net'
    const [module] = process.argv.slice(1)
    const {startTunnelRegistryServer} = await import('appium-ios-remotexpc')
    const {TvDevice} = await import(module)
    const received = []
    const server = net.createServer(socket => {
        const bytes = []
        received.push(bytes)
        socket.on('error', () => {})
        socket.on('data', chunk => bytes.push(chunk))
    })
    await new Promise(resolve => server.listen(0, '::1', resolve))
    const probe = net.createServer()
    await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve))
    const registryPort = probe.address().port
    await new Promise(resolve => probe.close(resolve))
    const now = Date.now()
    const tunnel = {udid: 'TV', deviceId: 0, address: '::1', rsdPort: 1, connectionType: 'WiFi', productId: 0,
        createdAt: now, lastUpdated: now, services: {'com.apple.coredevice.hid.indigo': {port: String(server.address().port)}}}
    await startTunnelRegistryServer({tunnels: {TV: tunnel}, metadata: {}}, registryPort, {refreshServices: async() => tunnel})

    const tv = new TvDevice('TV', {keyboard: 'us', warmupMs: 0, keyGapMs: 0, mount: async() => process.stdout.write('mount ')})
    // This TV grants no bytes beyond the first 65535, which is less than 300 key events.
    await tv.type(Array.from({length: 160}, () => ({usage: 4, modifiers: []})))
    await new Promise(resolve => setTimeout(resolve, 100))
    // Its last field shows that a message arrived whole.
    const events = received.map(bytes => Buffer.concat(bytes).toString('latin1').split('feature.remote.hid.keyboard').length - 1)
    const missing = await new TvDevice('TV', {keyboard: 'us', mount: async() => {
        throw new Error('mounted')
    }, load: async() => {
        const library = await import('appium-ios-remotexpc')
        return {Services: {startHidIndigoService: udid => library.Services.startSyslogService(udid)}}
    }}).open().catch(error => error.message)
    process.stdout.write(JSON.stringify({events, missing}))
    process.exit(0)
`

test('the installed library sends the keys, says when it is stuck and names a missing service', async t => {
    if (!await import('appium-ios-remotexpc').catch(() => null)) {
        t.skip('appium-ios-remotexpc is optional')
        return
    }
    const home = await mkdtemp(join(tmpdir(), 'mercury-tv-home-'))
    t.after(() => rm(home, {recursive: true, force: true}))
    const module = new URL('../lib/units/ios-device/plugins/native/tv-device.js', import.meta.url).href
    const {stdout} = await run(process.execPath, ['--input-type=module', '-e', REAL_LIBRARY, module], {
        cwd: fileURLToPath(new URL('..', import.meta.url)),
        env: {...process.env, HOME: home, XDG_DATA_HOME: join(home, 'data')}, timeout: 30000
    })
    const {events, missing} = JSON.parse(stdout.slice(stdout.lastIndexOf('{"events"')))
    // 160 keys go down and up, and each connection starts with two harmless messages.
    assert.equal(events.length, 2)
    assert.equal(events[0] + events[1], 160 * 2 + 2 * 2, 'none is lost and none arrives twice')
    assert.equal(missing, 'mounted')
})

test('automation on an Apple TV runs its own WebDriverAgent, which ends with the worker', async() => {
    const {default: automation, createWdaService} = await import('../lib/units/ios-device/plugins/wda/automation.js')
    const options = {serial: TV, tv: true, wdaPath: '/tmp/none', wdaHost: '127.0.0.1', wdaPort: 8100, mjpegPort: 9100}
    assert.equal(createWdaService(options).statusUrl, 'http://127.0.0.1:8100/status')
    assert.equal(createWdaService({...options, tv: false}).statusUrl, '')

    const group = {get: async() => ({}), isAutomation: () => true, keepalive() {}}
    const before = process.listeners('exit')
    const runner = await automation.invoke(options, group)
    const [onExit] = process.listeners('exit').filter(listener => !before.includes(listener))
    const events = []
    runner.create = () => ({
        start: async(...args) => events.push(['start', ...args.slice(0, 3)]),
        cleanup: async serial => events.push(['cleanup', serial])
    })
    await runner.start()
    onExit()
    // The ports of a simulator are its own; a TV always listens on the same two.
    assert.deepEqual(events, [['start', TV, undefined, undefined], ['cleanup', TV]])
    process.removeListener('exit', onExit)
})
