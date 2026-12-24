import assert from 'node:assert/strict'
import test from 'node:test'
import airplane from '../lib/units/device/plugins/airplane.js'
import {Any} from '../lib/wire/google/protobuf/any.js'
import wire from '../lib/wire/index.js'
import {WireRouter} from '../lib/wire/router.js'
import wireutil from '../lib/wire/util.js'
import {Envelope, TransactionDoneMessage} from '../lib/wire/wire.js'

/** @param knowsCommand Android 10 and older print a message for the unknown command and change nothing */
const phone = async({on = false, knowsCommand = true} = {}) => {
    const router = new WireRouter()
    const replies = []
    const device = {
        execOut: async command => {
            if (command === 'settings get global airplane_mode_on') {
                return `${Number(on)}\n`
            }
            assert.match(command, /^cmd connectivity airplane-mode (enable|disable)$/)
            on = knowsCommand ? command.endsWith('enable') : on
            return Buffer.from(knowsCommand ? '' : 'Unknown command: airplane-mode\n')
        }
    }
    await airplane.invoke({serial: 'phone-1'}, {getDevice: () => device}, router, {
        send: ([, data]) => replies.push(Any.unpack(Envelope.fromBinary(data).message, TransactionDoneMessage))
    })

    return {
        isOn: () => on,
        // The way the websocket unit sends it.
        set: async enabled => {
            router.handler()('channel', wireutil.transaction('reply', new wire.AirplaneSetMessage({enabled})))
            while (!replies.length) {
                await new Promise(resolve => setImmediate(resolve))
            }
            const {success, data} = replies.pop()
            return [success, data]
        }
    }
}

test('airplane mode can be turned on and off again', async() => {
    const {isOn, set} = await phone()

    assert.deepEqual(await set(true), [true, 'success'])
    assert.equal(isOn(), true)
    assert.deepEqual(await set(false), [true, 'success'])
    assert.equal(isOn(), false)
})

test('a phone that does not know the command does not count as changed', async() => {
    assert.deepEqual(await (await phone({knowsCommand: false})).set(true), [false, 'Airplane mode stayed off'])
    assert.deepEqual(await (await phone({knowsCommand: false, on: true})).set(false), [false, 'Airplane mode stayed on'])
})
