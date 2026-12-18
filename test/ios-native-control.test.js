import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import test from 'node:test'
import {setImmediate} from 'node:timers/promises'
import {FastInput} from '../lib/units/ios-device/plugins/native/fast-input.js'
import {ManualControl} from '../lib/units/ios-device/plugins/native/control.js'
import {AutomationRunner} from '../lib/units/ios-device/plugins/wda/automation.js'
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
    assert.deepEqual(events, ['ping', ['down', {x: 0.25, y: 0.25}], ['up', {x: 0.25, y: 0.25}], 'closed', 'start'])
    await assert.rejects(control.sample('down', point), /Automation/)
    await runner.stop()
    group.automated = true
    await control.warm()
    await assert.rejects(control.enqueue(() => control.type('private')), /Automation/)
    assert.equal(events.at(-1), 'stop')
    group.automated = false
    await control.sample('down', point)
    await control.release()
    assert.equal(events.at(-1), 'closed')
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
