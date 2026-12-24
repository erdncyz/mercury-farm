import assert from 'node:assert/strict'
import {once} from 'node:events'
import test from 'node:test'
import dbapi from '../lib/db/api.js'
import db from '../lib/db/index.js'
import wireutil from '../lib/wire/util.js'
import {
    BatteryEvent, ChangeQualityMessage, DeviceAbsentMessage, DeviceReadyMessage, DeviceStatus, DeviceStatusMessage, Envelope,
    InitializeIosDeviceState, JoinGroupMessage, LeaveGroupMessage, SizeIosDevice, UpdateIosDevice
} from '../lib/wire/wire.js'
import {startWebsocket} from './fakes/websocket.js'

const AYSE = 'ayse@example.com'
const BORA = 'bora@example.com'
const DEVICES = [
    {serial: 'pixel', channel: 'channel-pixel', group: {id: 'common'}, owner: {email: AYSE}},
    {serial: 'free', channel: 'channel-free', group: {id: 'common'}, owner: null},
    {serial: 'secret', channel: 'channel-secret', group: {id: 'others'}, owner: null}
]
const wanted = serial => ({requirements: {serial: {value: serial, match: 'exact'}}, timeout: 300_000})

/** Finds devices as MongoDB would for the two queries of the websocket unit. */
const withDevices = t => {
    const notes = []
    const findOne = async query => DEVICES.find(device => device.serial === query.serial &&
        (!query['group.id'] || query['group.id'].$in.includes(device.group.id))) || null
    const find = query => ({
        toArray: async() => DEVICES.filter(({owner, group}) => owner?.email === query['owner.email'] && query['group.id'].$in.includes(group.id))
    })
    t.mock.getter(db, 'devices', () => ({
        find,
        findOne,
        updateOne: async({serial}, change) => notes.push([serial, change.$set])
    }))
    t.mock.getter(db, 'users', () => ({findOne: async() => ({adbKeys: [], groups: {subscribed: ['common']}})}))
    return notes
}

/** What the page of `email` is told about its request, or "sent" when the device gets it. */
const ask = async({open, sent}, email, event, serial) => {
    const page = await open(email)
    sent.splice(0)
    page.send(event, `channel-${serial}`, 'tx.1', wanted(serial))
    for (let wait = 0; wait < 200; wait++) {
        if (sent.includes(`channel-${serial}`)) {
            page.close()
            return 'sent'
        }
        const refusal = page.packets.find(text => text.startsWith('42["tx.done"'))
        if (refusal) {
            page.close()
            return JSON.parse(refusal.slice(2))[2].data
        }
        await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.fail('no answer')
}

test('only its user and an admin end the session on a device', async t => {
    const unit = await startWebsocket(t)
    withDevices(t)

    // This page never joined the device: the session started in another one.
    assert.equal(await ask(unit, AYSE, 'group.kick', 'pixel'), 'sent')
    assert.equal(await ask(unit, 'admin@example.com', 'group.kick', 'pixel'), 'sent')
    assert.equal(await ask(unit, BORA, 'group.kick', 'pixel'), 'Device is not owned by you')
})

test('only its user opens and closes the remote connection of a device', async t => {
    const unit = await startWebsocket(t)
    withDevices(t)

    // An administrator looks on as well, and has no part in the connection of an automation run.
    for (const email of [BORA, 'admin@example.com']) {
        for (const event of ['connect.start', 'connect.stop']) {
            assert.equal(await ask(unit, email, event, 'pixel'), 'Device is not owned by you')
        }
    }
    const {sub, sent, open} = unit
    const page = await open(AYSE)
    sub.emit('message', wireutil.global, wireutil.pack(JoinGroupMessage, {
        serial: 'pixel', owner: {email: AYSE, name: AYSE, group: 'group'}, usage: ''
    }))
    await page.packet('42["device.change"')
    for (const event of ['connect.start', 'connect.stop']) {
        sent.splice(0)
        page.send(event, 'channel-pixel', `tx.${event}`)
        page.send('tx.punch', `tx.after ${event}`)
        await page.packet(`42["tx.punch","tx.after ${event}"`)
        assert.deepEqual(sent, ['channel-pixel'])
    }
    page.close()
})

test('a page may use a device as soon as the device says yes, before the farm has noted its new user', async t => {
    const {sub, sent, open} = await startWebsocket(t)
    withDevices(t)
    const reply = wireutil.reply('free')
    for (const [answer, arrived] of [[reply.fail('Already a member of another group'), false], [reply.okay(), true]]) {
        const page = await open(BORA)
        const asked = once(sub, 'sent', {signal: AbortSignal.timeout(5000)})
        page.send('group.invite', 'channel-free', 'tx.invite', wanted('free'))
        await asked
        sub.emit('message', 'tx.invite', answer)
        await page.packet('42["tx.done","tx.invite"')

        sent.splice(0)
        page.send('connect.start', 'channel-free', 'tx.connect')
        page.send('tx.punch', 'tx.end')
        await page.packet('42["tx.punch","tx.end"')
        page.close()
        assert.equal(sent.includes('channel-free'), arrived)
    }
})

test('nobody takes a device or writes a note on it that is not in their groups', async t => {
    const unit = await startWebsocket(t)
    const notes = withDevices(t)

    assert.equal(await ask(unit, BORA, 'group.invite', 'free'), 'sent')
    assert.equal(await ask(unit, BORA, 'group.invite', 'secret'), 'Device not found')

    await unit.emit(BORA, 'device.note', {serial: 'secret', note: 'mine'})
    await unit.emit(BORA, 'device.note', {serial: 'free', note: 'broken glass'})
    for (let wait = 0; wait < 100 && !notes.length; wait++) {
        await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.deepEqual(notes, [['free', {notes: 'broken glass'}]])
})

test('every request to an iPhone tells it where to answer', async t => {
    const {sub, open} = await startWebsocket(t)
    withDevices(t)
    const page = await open(AYSE)
    sub.emit('message', wireutil.global, wireutil.pack(JoinGroupMessage, {
        serial: 'pixel', owner: {email: AYSE, name: AYSE, group: 'group'}, usage: ''
    }))
    await page.packet('42["device.change"')

    const requests = {
        'clipboard.pasteIos': {text: 'a'}, 'clipboard.copyIos': undefined, 'device.poseIos': {pose: 'open'}, 'device.rebootIos': undefined,
        'device.installIos': {href: '/a'}, 'device.uninstallIos': {packageName: 'a'}, 'logcat.startIos': {filters: []},
        'logcat.stopIos': undefined, 'browser.openIos': {url: 'a://b'}, 'fs.listIos': {dir: '/'}, 'fs.retrieveIos': {file: '/a'},
        'screen.captureIos': undefined, 'display.repairIos': undefined
    }
    for (const [event, data] of Object.entries(requests)) {
        const asked = once(sub, 'sent', {signal: AbortSignal.timeout(5000)})
        page.send(event, 'channel-pixel', `tx.${event}`, data)
        const [channel, message] = await asked
        assert.deepEqual([channel, Envelope.fromBinary(message).channel], ['channel-pixel', `tx.${event}`])
    }
    page.close()
})

test('the stream quality that a user chooses reaches the device', async t => {
    const {sub, open} = await startWebsocket(t)
    withDevices(t)
    const page = await open(AYSE)
    sub.emit('message', wireutil.global, wireutil.pack(JoinGroupMessage, {
        serial: 'pixel', owner: {email: AYSE, name: AYSE, group: 'group'}, usage: ''
    }))
    await page.packet('42["device.change"')

    const chosen = []
    sub.on('sent', (channel, message) => {
        const {message: any} = Envelope.fromBinary(message)
        if (any?.typeUrl.endsWith('ChangeQualityMessage')) {
            chosen.push(ChangeQualityMessage.fromBinary(any.value).quality)
        }
    })
    for (const quality of [80, 'much', undefined, -1, 10]) {
        page.send('quality.change', 'channel-pixel', {quality})
    }
    page.send('tx.punch', 'tx.end')
    await page.packet('42["tx.punch","tx.end"')
    page.close()
    assert.deepEqual(chosen, [80, 10])
})

test('a page that stayed open while the server started again still controls its device', async t => {
    const {sent, open} = await startWebsocket(t)
    withDevices(t)
    for (const [email, arrived] of [[AYSE, true], [BORA, false]]) {
        const page = await open(email)
        await new Promise(resolve => setTimeout(resolve, 50))
        sent.splice(0)
        page.send('quality.change', 'channel-pixel', {quality: 80})
        page.send('tx.punch', 'tx.end')
        await page.packet('42["tx.punch","tx.end"')
        page.close()
        assert.equal(sent.includes('channel-pixel'), arrived)
    }
})

test('every page hears of a change once, however many are open', async t => {
    const {sub, open} = await startWebsocket(t)
    withDevices(t)
    const pages = [await open(AYSE), await open(BORA), await open(BORA)]
    sub.emit('message', wireutil.global, wireutil.pack(BatteryEvent, {
        serial: 'pixel', status: 'charging', health: 'good', source: 'usb', level: 80, scale: 100, temp: 25, voltage: 4
    }))
    for (const page of pages) {
        await page.packet('42["device.change"')
        page.send('tx.punch', 'tx.end')
        await page.packet('42["tx.punch","tx.end"')
        assert.equal(page.packets.filter(text => text.startsWith('42["device.change"')).length, 1)
        page.close()
    }
})

test('an open page learns that a restarted device is back', async t => {
    const {sub, open} = await startWebsocket(t)
    withDevices(t)
    const page = await open(AYSE)
    sub.emit('message', wireutil.global, wireutil.pack(DeviceAbsentMessage, {serial: 'pixel'}))
    sub.emit('message', wireutil.global, wireutil.pack(DeviceReadyMessage, {serial: 'pixel', channel: 'channel-pixel'}))
    page.send('tx.punch', 'tx.end')
    await page.packet('42["tx.punch","tx.end"')
    const changes = page.packets.filter(text => text.startsWith('42["device.change"')).map(text => JSON.parse(text.slice(2))[1].data)
    page.close()
    assert.deepEqual(changes.map(({present, ready}) => [present, ready]), [[false, undefined], [true, true]])
})

test('an open page does not take the next user of a device for another automation', async t => {
    const {sub, open} = await startWebsocket(t)
    withDevices(t)
    const page = await open(BORA)
    const owner = {email: AYSE, name: 'Ayse', group: 'group'}
    const steps = [
        [JoinGroupMessage, {serial: 'free', owner, usage: 'automation'}],
        [LeaveGroupMessage, {serial: 'free', owner, reason: 'ungroup_request'}],
        [JoinGroupMessage, {serial: 'free', owner}]
    ]
    const uses = []
    for (const [type, message] of steps) {
        page.packets.splice(0)
        sub.emit('message', wireutil.global, wireutil.pack(type, message))
        const [, {data}] = JSON.parse((await page.packet('42["device.change"')).slice(2))
        uses.push([data.usage, data.owner?.email])
    }
    page.close()
    assert.deepEqual(uses, [['automation', AYSE], [null, undefined], [null, AYSE]])
})

test('an open page learns that an iPhone Duo shows its other screen', async t => {
    const {sub, open} = await startWebsocket(t)
    withDevices(t)
    const page = await open(AYSE)
    sub.emit('message', wireutil.global, wireutil.pack(SizeIosDevice, {id: 'duo', width: 2007, height: 2853, scale: 3}))
    const [, {data}] = JSON.parse((await page.packet('42["device.change"')).slice(2))
    page.close()
    assert.deepEqual(data, {serial: 'duo', display: {width: 2007, height: 2853, scale: 3}})
})

test('an open page learns what a new iPhone is, also while it is not ready', async t => {
    const {sub, open} = await startWebsocket(t)
    withDevices(t)
    const iphone = {
        id: 'iphone', name: 'iPhone 17', platform: 'iOS', architecture: 'arm64e', sdk: '26.5', service: {hasAPNS: true}
    }
    const shown = {
        serial: 'iphone', manufacturer: 'Apple', model: 'iPhone 17', marketName: 'iPhone 17', product: 'iPhone 17',
        platform: 'iOS', version: '26.5', sdk: '26.5', abi: 'arm64e'
    }
    const learns = async(type, message) => {
        const page = await open(AYSE)
        sub.emit('message', wireutil.global, wireutil.pack(type, message))
        const [, {data}] = JSON.parse((await page.packet('42["device.change"')).slice(2))
        page.close()
        return data
    }
    assert.deepEqual(await learns(UpdateIosDevice, iphone), shown)
    assert.deepEqual(await learns(InitializeIosDeviceState, {
        serial: 'iphone', status: wireutil.toDeviceStatus('device'),
        provider: {channel: 'solo', name: 'mac', screenWsUrlPattern: ''},
        ports: {screenPort: 1, connectPort: 2},
        options: iphone
    }), {...shown, status: 3})

    const status = {serial: 'iphone', status: DeviceStatus.PREPARING}
    const change = {...status, likelyLeaveReason: 'status_change'}
    assert.deepEqual(await learns(DeviceStatusMessage, {...status, reason: 'unregistered'}), {...change, statusReason: 'unregistered'})
    // Without a reason the page forgets the one it had.
    assert.deepEqual(await learns(DeviceStatusMessage, status), {...change, statusReason: null})
})
