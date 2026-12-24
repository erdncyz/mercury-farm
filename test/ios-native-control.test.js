import assert from 'node:assert/strict'
import {EventEmitter, once} from 'node:events'
import {createServer} from 'node:http'
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {setImmediate, setTimeout as delay} from 'node:timers/promises'
import {createDevice} from '../lib/units/ios-device/plugins/device.js'
import {FastInput} from '../lib/units/ios-device/plugins/native/fast-input.js'
import {Idb} from '../lib/units/ios-device/plugins/native/idb.js'
import {TvDevice} from '../lib/units/ios-device/plugins/native/tv-device.js'
import {ManualControl} from '../lib/units/ios-device/plugins/native/control.js'
import native from '../lib/units/ios-device/plugins/native/index.js'
import {AutomationRunner} from '../lib/units/ios-device/plugins/wda/automation.js'
import {createGestureTracker, lacksNativeStream, usesWdaManualControl} from '../lib/units/ios-device/plugins/wda/manual.js'
import connectorModule, {DEVICE_TYPE} from '../lib/units/base-device/support/connector.js'
import {WireRouter} from '../lib/wire/router.js'
import wireutil from '../lib/wire/util.js'
import {
    BrowserOpenMessage, ConnectStartMessage, ConnectStopMessage, Envelope, ProbeMessage, TransactionDoneMessage
} from '../lib/wire/wire.js'

function fixture(simulator = false) {
    const group = Object.assign(new EventEmitter(), {
        isAutomation: () => group.automated, get: async() => ({email: 'owner'}), keepalive() {}
    })
    const events = []
    const options = {
        serial: 'test', wdaHost: 'localhost', wdaPort: 1234, mjpegPort: 5678,
        isSimulator: simulator, display: {width: 1201, height: 2401, rotation: 90, scale: 3},
        nativeDevice: {
            command: command => events.push(command),
            readLayout() {},
            touch: (phase, point) => events.push([phase, point]),
            close: () => events.push('closed')
        }
    }
    const control = new ManualControl(options, group)
    options.releaseInput = () => control.release()
    options.closeInput = () => control.release({close: true})
    return {group, events, options, control}
}

const point = {contact: 0, x: 0.25, y: 0.75}

test('simulator gestures are in points and retain the last sample under backpressure', async() => {
    const {control, events} = fixture(true)
    await control.sample('down', point)
    const moves = Array.from({length: 40}, (_, i) => control.sample('move', {...point, x: (i + 1) / 40}))
    await Promise.all([...moves, control.sample('up', {contact: 0})])
    assert.deepEqual(events[0], ['down', {x: 100, y: 600}])
    assert.deepEqual(events.at(-2), ['move', {x: 400, y: 600}])
    assert.deepEqual(events.at(-1), ['up', {x: 400, y: 600}])
    assert.ok(events.length < 10)
})

test('automation drains input and rejects manual actions until its runner is stopped', async() => {
    const {group, events, options, control} = fixture()
    const runner = new AutomationRunner(options, group, () => ({
        start: async() => events.push('start'),
        cleanup: async() => events.push('stop')
    }))
    assert.deepEqual(events, [])
    await control.warm()
    await control.sample('down', point)
    await Promise.all([runner.start(), runner.start()])
    assert.deepEqual(events, ['ping', 'keys', ['down', {x: 0.25, y: 0.25}], ['up', {x: 0.25, y: 0.25}], 'closed', 'start'])
    await assert.rejects(control.sample('down', point), /Automation/)
    await runner.stop()
    group.automated = true
    await control.warm()
    await assert.rejects(control.enqueue(() => control.type('private')), /Automation/)
    assert.equal(events.at(-1), 'stop')
    group.automated = false
    await control.sample('down', point)
    await control.release({close: true})
    assert.equal(events.at(-1), 'closed')
})

test('the stop of an automation is answered once the screen takes touches again', async() => {
    const {group, events, options} = fixture()
    const runner = new AutomationRunner(options, group, () => ({start: async() => {}, cleanup: async() => events.push('stop')}))
    options.warmInput = async() => {
        await setImmediate()
        events.push('warm')
    }
    await runner.start()
    await runner.stop()
    assert.deepEqual(events, ['closed', 'stop', 'warm'])
})

test('a session that ends keeps the input helper open for the next one', async() => {
    const {events, control} = fixture()
    await control.warm()
    await control.sample('down', point)
    await control.release()
    await control.warm()
    await control.release()
    assert.deepEqual(events, ['ping', 'keys', ['down', {x: 0.25, y: 0.25}], ['up', {x: 0.25, y: 0.25}], 'ping', 'keys'])
})

test('the input helper is primed before the first session and replaced when it dies', async t => {
    t.mock.timers.enable({apis: ['setInterval']})
    const {group, events, options, control} = fixture()
    group.get = async() => {
        throw new Error('No group')
    }
    options.nativeDevice.opens = 1
    control.standby()
    await control.tail
    assert.deepEqual(events.splice(0), ['ping', 'keys'])
    t.mock.timers.tick(30 * 1000)
    await control.tail
    assert.deepEqual(events.splice(0), ['ping'])
    options.nativeDevice.opens = 2
    t.mock.timers.tick(30 * 1000)
    await control.tail
    assert.deepEqual(events.splice(0), ['ping', 'keys'])
    options.automating = true
    t.mock.timers.tick(30 * 1000)
    await control.tail
    assert.deepEqual(events, [])
    clearInterval(control.keeper)
})

test('warming opens a new helper when the one kept open has died', async() => {
    const {events, options, control} = fixture()
    let dead = true
    options.nativeDevice.command = async command => {
        events.push(command)
        if (dead) {
            dead = false
            throw new Error('Fast Input closed')
        }
    }
    await control.warm()
    assert.deepEqual(events, ['ping', 'ping', 'keys'])
})

test('"repair touch" replaces the touch connection, except while a test drives the device', async() => {
    const {group, events, options, control} = fixture()
    await control.sample('down', point)
    events.splice(0)
    await control.repair()
    assert.deepEqual(events.map(event => Array.isArray(event) ? event[0] : event), ['up', 'closed', 'ping', 'keys'])

    group.automated = true
    await assert.rejects(control.repair(), /Automation owns input/)
    group.automated = false
    options.automating = true
    await assert.rejects(control.repair(), /Automation owns input/)
    assert.equal(events.length, 4)

    const simulator = fixture(true)
    await simulator.control.repair()
    assert.deepEqual(simulator.events, [])
})

test('the page hears of the repair once touches arrive again, or why they do not', async() => {
    const {group, options} = fixture()
    const router = new WireRouter()
    const sent = []
    const answers = () => sent.filter(([channel]) => channel === 'tx.1').map(([, data]) => {
        const {success, data: text} = TransactionDoneMessage.fromBinary(Envelope.fromBinary(data).message.value)
        return [success, text]
    })
    await native.invoke(options, {send: message => sent.push(message)}, router, group, {})
    await options.control.tail
    const probe = async() => {
        router.handler()('solo', wireutil.pack(ProbeMessage, {}, 'tx.1'))
        await delay(10)
    }

    const opened = Promise.withResolvers()
    options.nativeDevice.command = () => opened.promise
    await probe()
    assert.deepEqual(answers(), [])
    opened.resolve()
    await delay(10)
    assert.deepEqual(answers(), [[true, 'success']])

    options.nativeDevice.command = async() => {
        throw new Error('Fast Input timeout')
    }
    await probe()
    assert.deepEqual(answers()[1], [false, 'Fast Input timeout'])

    // Nobody uses the phone: Mercury asks it only to report itself.
    group.get = async() => {
        throw new Error('no group')
    }
    await probe()
    assert.equal(answers().length, 2)
})

test('a phone that sleeps wakes for whoever takes it, and one that is awake keeps its app', async() => {
    const {group, options} = fixture()
    const pressed = []
    options.nativeDevice.button = async name => pressed.push(name)
    let asleep = true
    options.refreshDisplay = async() => ({...options.display, asleep})
    await native.invoke(options, {send() {}}, new WireRouter(), group, {})
    const taken = async() => {
        group.emit('join')
        await options.control.tail
        return pressed.splice(0)
    }
    assert.deepEqual(await taken(), ['unlock'])
    asleep = false
    assert.deepEqual(await taken(), [])
    // Appium unlocks the phone with a session of its own.
    asleep = true
    group.automated = true
    assert.deepEqual(await taken(), [])
})

test('the display of a phone tells whether its screen sleeps', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'mercury-display-'))
    const {PATH} = process.env
    t.after(async() => {
        process.env.PATH = PATH
        await rm(dir, {recursive: true})
    })
    process.env.PATH = `${dir}:${PATH}`
    const displayWhile = async backlightState => {
        const result = {displays: [
            {primary: true, nativeSize: [1206, 2622], currentOrientation: 'rot90', pointScale: 3, backlightState}
        ]}
        await writeFile(join(dir, 'xcrun'), `#!/bin/sh\necho '${JSON.stringify({result})}'\n`, {mode: 0o755})
        return new FastInput('test').display()
    }
    assert.deepEqual(await displayWhile('activeOn'), {width: 1206, height: 2622, scale: 3, rotation: 270, asleep: false})
    for (const [state, asleep] of [['off', true], ['inactiveOn', true], ['activeDimmed', false], [undefined, false]]) {
        assert.equal((await displayWhile(state)).asleep, asleep, state)
    }
})

test('release aborts pending startup before a new session can claim the device', async() => {
    const {group, options} = fixture(true)
    const pending = Promise.withResolvers()
    const runner = new AutomationRunner(options, group, () => ({
        start: async(serial, port, mjpeg, signal) => {
            assert.equal(port, options.wdaPort)
            await pending.promise
            assert.equal(signal.aborted, true)
        },
        cleanup: async() => {}
    }))
    const cancelled = assert.rejects(runner.start(), /abort/i)
    await setImmediate()
    await runner.stop()
    await cancelled
    assert.equal(options.automating, false)
    pending.resolve()
})

test('unmarked connect, observer lookup and Inspector stop cannot control the API runner', async() => {
    const router = new WireRouter()
    const connector = await connectorModule.invoke({}, router, {send() {}})
    const calls = []
    connector.init({serial: 'ios', deviceType: DEVICE_TYPE.IOS, handlers: {
        allowInspector: () => true,
        start: async() => { calls.push('start'); return 'localhost:1234' },
        stop: async() => calls.push('stop')
    }})
    const send = async(type, purpose) => {
        router.handler()('txn', wireutil.pack(type, {purpose}))
        await setImmediate()
    }
    await send(ConnectStartMessage)
    await connector.getUrl('viewer')
    assert.deepEqual(calls, [])
    await send(ConnectStartMessage, 'automation')
    await send(ConnectStopMessage, 'inspector')
    await send(ConnectStopMessage)
    assert.deepEqual(calls, ['start'])
    await send(ConnectStopMessage, 'automation')
    await send(ConnectStartMessage, 'inspector')
    await send(ConnectStopMessage, 'inspector')
    assert.deepEqual(calls, ['start', 'stop', 'start', 'stop'])
})

test('physical buttons bypass the legacy Fast Input button ABI', async() => {
    const {control, options, events} = fixture()
    options.nativeDevice.button = name => events.push(name)
    for (const key of ['home', 'app_switch', 'power', 'volume_up', 'volume_down', 'mute']) {
        await control.enqueue(() => control.press(key))
    }
    assert.deepEqual(events, ['home', 'appSwitcher', 'lock', 'volume-up', 'volume-down', 'mute'])
})

test('Home leaves the app switcher of a simulator, which takes a second press', async() => {
    const {control, options, events} = fixture(true)
    const at = []
    options.nativeDevice.hid = (...steps) => {
        events.push(...steps.filter(({press}) => !press.direction).map(({press}) => press.action.button.button))
        at.push(Date.now())
    }
    const press = key => control.enqueue(() => control.press(key))
    await press('home')
    assert.deepEqual(events.splice(0), [1])

    // The app switcher itself opens with two quick presses.
    await press('app_switch')
    assert.deepEqual(events.splice(0), [1, 1])
    await press('home')
    assert.deepEqual(events.splice(0), [1, 1])
    assert.ok(at.at(-1) - at.at(-2) >= 500, `${at.at(-1) - at.at(-2)} ms`)
    await press('home')
    assert.deepEqual(events.splice(0), [1])

    // A touch in the switcher has opened an app.
    await press('app_switch')
    await control.sample('down', point)
    await control.sample('up', point)
    events.length = 0
    await press('home')
    assert.deepEqual(events, [1])
})

test('browser keys reach iOS, keys without an iOS use are ignored and unknown ones are named', async() => {
    for (const simulator of [false, true]) {
        const {control, options, events} = fixture(simulator)
        options.nativeDevice.hid = down => events.push('key ' + down.press.action.key.keycode)
        for (const key of ['move_home', 'page_up', 'move_end', 'page_down', 'f1', 'f12']) {
            await control.enqueue(() => control.press(key))
        }
        assert.deepEqual(events, ['key 74', 'key 75', 'key 77', 'key 78', 'key 58', 'key 69'])
        for (const key of ['caps_lock', 'num_lock', 'insert', 'menu']) {
            await control.enqueue(() => control.press(key))
        }
        assert.equal(events.length, 6)
        await assert.rejects(control.enqueue(() => control.press('media_stop')), /Unsupported iOS button: media_stop/)
    }
})

test('text is typed with the keys of the phone\'s own layout, and what no key carries is pasted', async() => {
    const {control, options, events} = fixture()
    const input = new FastInput('test')
    input.child = {}
    input.command = async line => events.push(line)
    let layout = 'tr'
    Object.assign(options.nativeDevice, {layout: async() => layout, type: input.type.bind(input)})
    control.clipboard = async text => events.push(`pasteboard: ${text}`)
    const type = async text => {
        await control.enqueue(() => control.type(text))
        return events.splice(0)
    }
    // A modifier goes down in a report of its own, or iOS types a plain v instead of pasting.
    const paste = ['keys 227', 'keys 227 25', 'keys 227', 'keys']

    assert.deepEqual(await type('i\u0131'), ['keys 52', 'keys', 'keys 12', 'keys'])
    assert.deepEqual(await type('\u0130\u015ea'), [
        'keys 225', 'keys 225 52', 'keys 225', 'keys 225 51', 'keys 225', 'keys', 'keys 4', 'keys'
    ])
    assert.deepEqual(await type('ok \u{1F44D}'), ['pasteboard: ok \u{1F44D}', ...paste])
    assert.deepEqual(await type('two\nlines'), ['pasteboard: two\nlines', ...paste])
    // Two hundred characters take six seconds. A longer text comes in at once.
    assert.equal((await type('a'.repeat(200))).length, 400)
    assert.deepEqual(await type('a'.repeat(201)), [`pasteboard: ${'a'.repeat(201)}`, ...paste])

    // A keyboard Mercury has no table for: most keys type the same as on a US one.
    layout = null
    assert.deepEqual(await type('i'), ['keys 12', 'keys'])
    assert.deepEqual(await type('\u0131'), ['pasteboard: \u0131', ...paste])

    // The rest of a text does not follow into the next session.
    input.command = async line => {
        if (events.push(line) === 4) {
            control.release()
        }
    }
    assert.deepEqual(await type('AAAAAA'), ['keys 225', 'keys 225 4', 'keys 225', 'keys 225 4', 'keys 225', 'keys'])
})

test('Home uses the bottom edge and releases the contact even when a move fails', async() => {
    const input = new FastInput('test')
    const commands = []
    input.command = async line => {
        commands.push(line)
        if (line.startsWith('edge move ')) throw new Error('transport lost')
    }
    await assert.rejects(input.button('home'), /transport lost/)
    assert.deepEqual(commands.map(line => line.split(' ').slice(0, 2).join(' ')), ['edge down', 'edge move', 'edge up'])
})

test('the finger flicks for Home, and slows down and rests for the app switcher', async() => {
    const swipe = async name => {
        const input = new FastInput('test')
        const heights = []
        input.command = async line => heights.push(Number(line.split(' ')[3]))
        const started = Date.now()
        await input.button(name)
        assert.equal(heights.at(-1), heights.at(-2), 'the finger lifts where it is')
        return {last: heights.at(-3) - heights.at(-2), first: heights[0] - heights[1], took: Date.now() - started}
    }
    const [home, switcher] = await Promise.all([swipe('home'), swipe('appSwitcher')])
    assert.ok(Math.abs(home.last - home.first) < 0.001)
    assert.ok(switcher.last < switcher.first / 10)
    assert.ok(switcher.took > home.took + 450)
})

test('Home and the app switcher use the hardware Home press when the device is rotated', async() => {
    const input = new FastInput('test')
    const pressed = []
    const commands = []
    input.buttons = async() => ({pressButton: async(name, {pressCount}) => pressed.push([name, pressCount])})
    input.command = async line => commands.push(line)
    await input.button('home', 90)
    await input.button('appSwitcher', 270)
    assert.deepEqual(pressed, [['home', 1], ['home', 2]])
    assert.deepEqual(commands, [])
    await input.button('home', 0)
    assert.equal(pressed.length, 2)
    assert.ok(commands[0].startsWith('edge down 0.5 0.996'))
})

test('the Home key tells Fast Input how the screen is held', async() => {
    const {control, options} = fixture()
    const calls = []
    options.nativeDevice.button = (name, rotation) => calls.push([name, rotation])
    await control.enqueue(() => control.press('home'))
    await control.enqueue(() => control.press('app_switch'))
    assert.deepEqual(calls, [['home', 90], ['appSwitcher', 90]])
})

test('a web page opens in Safari and any other link in the app that claims it, and the page hears how it went', async t => {
    const bin = await mkdtemp(join(tmpdir(), 'mercury-links-'))
    const {PATH} = process.env
    t.after(async() => {
        process.env.PATH = PATH
        await rm(bin, {recursive: true, force: true})
    })
    process.env.PATH = `${bin}:${PATH}`
    const calls = join(bin, 'calls')
    // No app claims the second link: devicectl gives up on it only much later.
    await writeFile(join(bin, 'xcrun'), `#!/bin/sh\necho "$@" >> '${calls}'\ncase "$*" in *unknown*) sleep 1; exit 1;; esac\n`, {mode: 0o755})

    const answers = {}
    for (const simulator of [false, true]) {
        const {group, options} = fixture(simulator)
        const router = new WireRouter()
        const sent = []
        await native.invoke(options, {send: ([channel, data]) => sent.push([channel, data])}, router, group, {})
        const open = (channel, url) => router.handler()(channel, wireutil.pack(BrowserOpenMessage, {url}))
        open('unknown', 'unknown://x')
        open('app', 'myapp://show?id=1 2')
        open('web', 'https://example.com/a')
        open('option', '--help')
        const replies = () => sent.filter(([channel]) => ['unknown', 'app', 'web', 'option'].includes(channel))
        while (replies().length < 4) {
            await delay(20)
        }
        answers[simulator] = replies().map(([channel, data]) =>
            [channel, TransactionDoneMessage.fromBinary(Envelope.fromBinary(data).message.value).success])
    }

    // The link nobody claims is answered last: it holds up nothing behind it.
    for (const replies of Object.values(answers)) {
        assert.deepEqual(replies.at(-1), ['unknown', false])
        assert.deepEqual(Object.fromEntries(replies), {app: true, web: true, option: false, unknown: false})
    }
    const lines = (await readFile(calls, 'utf8')).trim().split('\n').filter(line => /openurl|payload/i.test(line)).sort()
    assert.deepEqual(lines, [
        'devicectl device process launch --device test --payload-url https://example.com/a com.apple.mobilesafari',
        'devicectl device process openURL --device test myapp://show?id=1%202',
        'devicectl device process openURL --device test unknown://x',
        'simctl openurl test https://example.com/a',
        'simctl openurl test myapp://show?id=1%202',
        'simctl openurl test unknown://x'
    ])
})

test('physical devices below iOS 27 keep WDA manual control', () => {
    assert.equal(usesWdaManualControl({deviceInfo: {os_version: 'iOS 18.4'}}), true)
    assert.equal(usesWdaManualControl({deviceInfo: {os_version: 'iOS 26.7'}}), true)
    assert.equal(usesWdaManualControl({deviceInfo: {os_version: 'iOS 0.0'}}), true)
    assert.equal(usesWdaManualControl({deviceInfo: {os_version: 'iOS 27.2'}}), false)
    assert.equal(usesWdaManualControl({isSimulator: true, deviceInfo: {os_version: 'iOS 18.6'}}), false)

    // The native stream is still tried where the version could not be read.
    const lacking = ['iOS 15.8', 'iOS 26.7', 'iOS 27.0', 'iOS 0.0', undefined].map(version => lacksNativeStream({os_version: version}))
    assert.deepEqual(lacking, [true, true, false, false, false])
})

test('every device gets what can measure its display, and below iOS 27 that is WebDriverAgent', async t => {
    let answer
    const asked = []
    const server = createServer((req, res) => {
        asked.push(`${req.method} ${req.url}`)
        res.end(JSON.stringify({value: answer, sessionId: null}))
    })
    await once(server.listen(0, '127.0.0.1'), 'listening')
    t.after(() => server.close())
    const device = (version, kind) => createDevice({
        serial: 'test', wdaHost: '127.0.0.1', wdaPort: server.address().port, deviceInfo: {os_version: version}, ...kind
    })

    // What an iPhone 12 with iOS 26.6 answers. CoreDevice says that it "does not report display information".
    answer = {statusBarSize: {width: 390, height: 47}, scale: 3, screenSize: {width: 390, height: 844}, displayId: 1}
    const iphone = device('iOS 26.6.1')
    assert.deepEqual(await iphone.display(), {width: 1170, height: 2532, scale: 3, rotation: 0})
    answer.screenSize = {width: 844, height: 390}
    assert.deepEqual(await iphone.display(), {width: 2532, height: 1170, scale: 3, rotation: 90})
    assert.deepEqual(asked, Array(2).fill('GET /wda/screen'))
    answer = {error: 'unknown error', message: 'The app does not answer'}
    await assert.rejects(iphone.display(), /did not measure/)

    assert.ok(device('iOS 27.3') instanceof FastInput)
    assert.ok(device('iOS 18.6', {isSimulator: true}) instanceof Idb)
    assert.ok(device('tvOS 27.3', {tv: true}) instanceof TvDevice)
    assert.equal((await device('tvOS 26.5', {tv: true}).display()).width, 1920)
})

test('an Apple TV follows the same rule, but its simulator has no native screen', () => {
    assert.equal(usesWdaManualControl({deviceInfo: {os_version: 'tvOS 18.4'}}), true)
    assert.equal(usesWdaManualControl({deviceInfo: {os_version: 'tvOS 26.7'}}), true)
    assert.equal(usesWdaManualControl({deviceInfo: {os_version: 'tvOS 27.0'}}), false)
    assert.equal(usesWdaManualControl({deviceInfo: {os_version: 'tvOS 28.1'}}), false)
    assert.equal(usesWdaManualControl({isSimulator: true, deviceInfo: {os_version: 'tvOS 27.3'}}), true)
})

test('streamed touches become one WDA tap or swipe when the finger lifts', () => {
    let now = 0
    const gestures = createGestureTracker(() => now)

    gestures.down({x: 0.5, y: 0.5, contact: 0})
    gestures.move({x: 0.501, y: 0.501, contact: 0})
    assert.equal(gestures.up({contact: 0}), null)

    gestures.down({x: 0.5, y: 0.8, contact: 0})
    gestures.move({x: 0.5, y: 0.6, contact: 0})
    gestures.move({x: 0.9, y: 0.9, contact: 1})
    now = 1000
    assert.deepEqual(gestures.up({contact: 0}), {fromX: 0.5, fromY: 0.8, toX: 0.5, toY: 0.6, duration: 0.12})

    now = 2000
    gestures.down({x: 0.5, y: 0.8, contact: 0})
    gestures.move({x: 0.5, y: 0.45, contact: 0})
    now = 2100
    assert.equal(gestures.up({contact: 0}).duration, 0.1)

    assert.equal(gestures.down({x: 0.1, y: 0.1, contact: 1}), false)
    assert.equal(gestures.up({contact: 1}), false)

    gestures.down({x: 0.5, y: 0.8, contact: 0})
    gestures.swiped()
    gestures.move({x: 0.5, y: 0.2, contact: 0})
    assert.equal(gestures.up({contact: 0}), null)
})

test('the Home key reads the rotation again, so an app that just turned the screen gets the right edge', async() => {
    const {options, control} = fixture()
    const pressed = []
    options.nativeDevice.button = async(name, rotation) => pressed.push([name, rotation])
    options.display.rotation = 0
    options.refreshDisplay = async() => ({...options.display, rotation: 270})
    await control.press('home')
    await control.press('app_switch')
    options.refreshDisplay = async() => {
        throw new Error('probe failed')
    }
    await control.press('home')
    assert.deepEqual(pressed, [['home', 270], ['appSwitcher', 270], ['home', 0]])
})

test('a Home swipe that met an app turning to landscape is followed by the hardware press', async t => {
    t.mock.timers.enable({apis: ['setTimeout']})
    const {options, control} = fixture()
    const pressed = []
    options.nativeDevice.button = async(name, rotation) => pressed.push([name, rotation])
    let rotation = 0
    options.refreshDisplay = async() => ({...options.display, rotation})
    await control.enqueue(() => control.press('home'))
    rotation = 270
    t.mock.timers.tick(700)
    await setImmediate()
    await control.tail
    assert.deepEqual(pressed.splice(0), [['home', 0], ['home', 270]])

    // Home that worked leaves a portrait home screen: nothing more is pressed.
    rotation = 0
    await control.enqueue(() => control.press('home'))
    t.mock.timers.tick(700)
    await setImmediate()
    await control.tail
    assert.deepEqual(pressed, [['home', 0]])
})
