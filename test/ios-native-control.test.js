import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import test from 'node:test'
import {setImmediate} from 'node:timers/promises'
import {FastInput} from '../lib/units/ios-device/plugins/native/fast-input.js'
import {ManualControl} from '../lib/units/ios-device/plugins/native/control.js'
import {AutomationRunner} from '../lib/units/ios-device/plugins/wda/automation.js'
import {createGestureTracker, usesWdaManualControl} from '../lib/units/ios-device/plugins/wda/manual.js'
import connectorModule, {DEVICE_TYPE} from '../lib/units/base-device/support/connector.js'
import {WireRouter} from '../lib/wire/router.js'
import wireutil from '../lib/wire/util.js'
import {ConnectStartMessage, ConnectStopMessage} from '../lib/wire/wire.js'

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

test('Home and the app switcher use the hardware Home press when the device is rotated', async() => {
    const input = new FastInput('test')
    const pressed = []
    const commands = []
    input.buttons = async() => ({pressButton: async name => pressed.push(name)})
    input.command = async line => commands.push(line)
    await input.button('home', 90)
    await input.button('appSwitcher', 270)
    assert.deepEqual(pressed, ['home', 'home', 'home'])
    assert.deepEqual(commands, [])
    await input.button('home', 0)
    assert.equal(pressed.length, 3)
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

test('physical devices below iOS 27 keep WDA manual control', () => {
    assert.equal(usesWdaManualControl({deviceInfo: {os_version: 'iOS 18.4'}}), true)
    assert.equal(usesWdaManualControl({deviceInfo: {os_version: 'iOS 26.7'}}), true)
    assert.equal(usesWdaManualControl({deviceInfo: {os_version: 'iOS 0.0'}}), true)
    assert.equal(usesWdaManualControl({deviceInfo: {os_version: 'iOS 27.2'}}), false)
    assert.equal(usesWdaManualControl({isSimulator: true, deviceInfo: {os_version: 'iOS 18.6'}}), false)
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
