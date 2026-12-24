import assert from 'node:assert/strict'
import test from 'node:test'
import clipboard from '../lib/units/device/plugins/clipboard.js'
import {loadServiceWire} from '../lib/units/device/resources/service-wire.js'
import * as pathutil from '../lib/util/pathutil.cjs'
import {WireRouter} from '../lib/wire/router.js'
import wireutil from '../lib/wire/util.js'
import {CopyMessage, TransactionDoneMessage} from '../lib/wire/wire.js'

const wire = loadServiceWire(pathutil.vendor('STFService/wire.proto'))
const hex = message => message.encode().toString('hex')

// The bytes are what protobufjs 5 made of the same values. STFService on the devices expects exactly these.
test('commands for the app on the device keep their bytes', () => {
    assert.equal(hex(new wire.Envelope(null, wire.MessageType.DO_WAKE, new wire.DoWakeRequest().encode())), '10041a00')
    assert.equal(hex(new wire.Envelope(7, wire.MessageType.GET_VERSION, Buffer.of(255))), '080710081a01ff')
    assert.equal(hex(new wire.SetRotationRequest(0, false)), '08001000')
    assert.equal(hex(new wire.SetRotationRequest(90, true)), '085a1001')
    assert.equal(hex(new wire.GetPropertiesRequest(['imei', 'iccid'])), '0a04696d65690a056963636964')
    assert.equal(hex(new wire.SetClipboardRequest(wire.ClipboardType.TEXT, 'ğ')), '08011202c49f')
    assert.equal(hex(new wire.KeyEventRequest({event: wire.KeyEvent.PRESS, keyCode: 3, shiftKey: false})), '080210031800')
    assert.equal(hex(new wire.GetAccountsRequest({type: null})), '')
})

test('answers of the app have a value for every field', () => {
    assert.deepEqual(wire.GetVersionResponse.decode(Buffer.from('0801', 'hex')), {success: true, version: null})
    assert.deepEqual(wire.GetAccountsResponse.decode(Buffer.from('0801', 'hex')), {success: true, accounts: []})
    assert.deepEqual(wire.ConnectivityEvent.decode(Buffer.from('08011204574946492800', 'hex')), {
        connected: true, type: 'WIFI', subtype: null, failover: null, roaming: false
    })

    const app = {name: 'Chrome', component: 'com.android.chrome/.Main', selected: true, system: false}
    const {message, ...envelope} = wire.Envelope.decode(new wire.Envelope(
        3, wire.MessageType.GET_BROWSERS, new wire.GetBrowsersResponse(true, true, [app]).encode()
    ).encode())
    assert.deepEqual(envelope, {id: 3, type: wire.MessageType.GET_BROWSERS})
    assert.deepEqual(wire.GetBrowsersResponse.decode(message), {success: true, selected: true, apps: [app]})
})

test('a clipboard without text is empty', async() => {
    const router = new WireRouter()
    const answer = new Promise(resolve => {
        const page = new WireRouter().on(TransactionDoneMessage, (_channel, message) => resolve(message)).handler()
        clipboard.invoke({serial: 'phone'}, router, {send: args => page(...args)}, {
            copy: async() => wire.GetClipboardResponse.decode(Buffer.from('08011001', 'hex')).text
        })
    })
    router.handler()('solo', wireutil.pack(CopyMessage, {}))
    assert.partialDeepStrictEqual(await answer, {success: true, data: ''})
})

test('a message with a missing or a wrong value is not sent', () => {
    assert.throws(() => new wire.SetRotationRequest(90).encode(), /SetRotationRequest: lock is missing/)
    assert.throws(() => new wire.SetWifiEnabledRequest('true').encode(), /enabled: boolean expected/)
    assert.throws(() => new wire.SetRingerModeRequest(7).encode(), /mode: enum value expected/)
    assert.throws(() => wire.GetVersionResponse.decode(Buffer.alloc(0)), /success/)
})
