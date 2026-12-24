import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import test from 'node:test'
import dbapi from '../lib/db/api.js'
import groupPlugin from '../lib/units/base-device/plugins/group.js'
import {bookDevice, releaseBooking} from '../lib/units/api/controllers/devices.js'
import {NoGroupError} from '../lib/util/grouputil.js'
import {encode} from '../lib/util/jwtutil.js'
import ChannelManager from '../lib/wire/channelmanager.js'
import {WireRouter} from '../lib/wire/router.js'
import {DeviceBookedMessage, DevicePresentMessage, Envelope, JoinGroupMessage, LeaveGroupMessage} from '../lib/wire/wire.js'
import wireutil from '../lib/wire/util.js'
import {Any} from '../lib/wire/google/protobuf/any.js'

const MINUTE = 60 * 1000
const SECRET = 'only for this test'
const AYSE = {email: 'ayse@example.com', name: 'Ay\u015fe', group: 'group-ayse'}
const BORA = {email: 'bora@example.com', name: 'Bora', group: 'group-bora'}

/** A device worker, and the API that talks to it over the wire. */
const farm = async(t, {timeout = 5 * MINUTE} = {}) => {
    t.mock.timers.enable({apis: ['setTimeout', 'Date'], now: new Date('2026-12-23T20:00:00Z')})
    const announced = []
    const channelRouter = new EventEmitter()
    const channels = new ChannelManager()
    const router = new WireRouter()
    const push = {
        send([channel, data]) {
            const {message} = Envelope.fromBinary(data)
            const type = [DeviceBookedMessage, JoinGroupMessage, LeaveGroupMessage]
                .find(({typeName}) => message.typeUrl === Any.typeNameToUrl(typeName))
            if (type) {
                const {duration} = Any.unpack(message, type)
                announced.push(duration === undefined ? type.typeName : `${type.typeName} ${duration}`)
            }
            channelRouter.emit(channel, channel, data)
        }
    }
    const group = await groupPlugin.invoke({serial: 'pixel', groupTimeout: timeout}, {channel: 'solo'}, router, push,
        {subscribe() {}, unsubscribe() {}}, channels)
    t.after(() => group.leave('end of the test').catch(() => {}))

    const device = {serial: 'pixel', channel: 'solo', present: true, ready: true, owner: null}
    const written = []
    t.mock.method(dbapi, 'touchAccessToken', async() => {})
    t.mock.method(dbapi, 'loadUser', async email => ({
        ...[AYSE, BORA].find(user => user.email === email),
        groups: {subscribed: ['common']}
    }))
    t.mock.method(dbapi, 'loadDevice', async(groups, serial) => groups.includes('common') && serial === 'pixel' ? device : null)
    t.mock.method(dbapi, 'enhanceStatusChangedAt', async(serial, duration) => written.push(['booked', duration]))
    t.mock.method(dbapi, 'setDeviceOwner', async(serial, owner) => written.push(['owner', owner && owner.email]))

    const ask = async(handle, user, {serial = 'pixel', duration} = {}) => {
        const answer = {status: 200}
        await handle({
            headers: {authorization: `Bearer ${encode({payload: user, secret: SECRET, header: {exp: Date.now() + MINUTE}})}`},
            params: {serial},
            body: {duration},
            options: {
                secret: SECRET,
                channelRouter,
                sub: {subscribe() {}, unsubscribe() {}},
                push: {send: ([channel, data]) => router.handler()(channel, data)}
            }
        }, {
            setHeader() {},
            status(code) {
                answer.status = code
                return this
            },
            json(body) {
                Object.assign(answer, body)
            }
        })
        return answer
    }
    /** What the farm says when it hears of a device again that it had taken for gone. */
    const find = serial => router.handler()(wireutil.global, wireutil.pack(DevicePresentMessage, {serial}))
    return {announced, ask, channels, device, find, group, written}
}

test('a booked device stays with its user, however long nobody touches it', async t => {
    const {announced, ask, device, group, written} = await farm(t)
    await group.join(AYSE, 5 * MINUTE, '', [])
    device.owner = AYSE

    const answer = await ask(bookDevice, AYSE, {duration: 15})
    assert.equal(answer.status, 200)
    assert.equal(answer.bookedUntil, '2026-12-23T20:15:00.000Z')
    assert.deepEqual(written, [['booked', 15 * MINUTE]])
    assert.deepEqual(announced, ['JoinGroupMessage', `DeviceBookedMessage ${15 * MINUTE}`])

    t.mock.timers.tick(14 * MINUTE)
    assert.equal(await group.get(), AYSE)
    group.keepalive()

    // The booking is over, but its user has just been there: the usual idle time counts from then on.
    t.mock.timers.tick(4 * MINUTE)
    assert.equal(await group.get(), AYSE)
    t.mock.timers.tick(MINUTE)
    await assert.rejects(group.get(), NoGroupError)
    assert.equal(announced.at(-1), 'LeaveGroupMessage')
})

test('after a break in the connection the device says who has it, and for how long', async t => {
    const {announced, ask, device, find, group} = await farm(t)
    find('pixel')
    assert.deepEqual(announced, [])

    await group.join(AYSE, 5 * MINUTE, '', [])
    device.owner = AYSE
    announced.length = 0
    find('another')
    assert.deepEqual(announced, [])
    find('pixel')
    assert.deepEqual(announced, ['JoinGroupMessage'])

    await ask(bookDevice, AYSE, {duration: 60})
    t.mock.timers.tick(20 * MINUTE)
    announced.length = 0
    find('pixel')
    assert.deepEqual(announced, ['JoinGroupMessage', `DeviceBookedMessage ${40 * MINUTE}`])
    assert.equal(await group.get(), AYSE)
})

test('releasing the booking leaves the device to the one who is using it', async t => {
    const {announced, ask, device, group, written} = await farm(t)
    await group.join(AYSE, 5 * MINUTE, '', [])
    device.owner = AYSE
    await ask(bookDevice, AYSE, {duration: 60})
    written.length = 0

    assert.equal((await ask(releaseBooking, AYSE)).status, 200)
    assert.deepEqual(written, [['booked', 0]])
    assert.equal(announced.at(-1), 'DeviceBookedMessage 0')
    assert.equal(await group.get(), AYSE)

    t.mock.timers.tick(5 * MINUTE)
    await assert.rejects(group.get(), NoGroupError)
})

test('a device nobody uses is taken with the booking and given back with its release', async t => {
    const {announced, ask, device, group, written} = await farm(t)

    assert.equal((await ask(bookDevice, AYSE, {duration: 30})).status, 200)
    assert.deepEqual(written, [['booked', 30 * MINUTE], ['owner', AYSE.email]])
    assert.equal((await group.get()).email, AYSE.email)
    assert.equal((await ask(bookDevice, BORA, {duration: 30})).status, 403)

    device.owner = AYSE
    written.length = 0
    assert.equal((await ask(releaseBooking, AYSE)).status, 200)
    assert.deepEqual(written, [['booked', 0], ['owner', null]])
    assert.deepEqual(announced, ['JoinGroupMessage', `DeviceBookedMessage ${30 * MINUTE}`, 'LeaveGroupMessage'])

    // Opened in the meantime, it stays with the one who has it open.
    await ask(bookDevice, AYSE, {duration: 30})
    await group.join(AYSE, 5 * MINUTE, '', [])
    await ask(releaseBooking, AYSE)
    assert.equal((await group.get()).email, AYSE.email)
})

test('nobody books a device of others: in use, booked, or outside their groups', async t => {
    const {ask, device, group, written} = await farm(t)
    assert.equal((await ask(bookDevice, BORA, {serial: 'foreign', duration: 30})).status, 404)

    // The database may not know the user yet; the device does.
    await group.join(AYSE, 5 * MINUTE, '', [])
    assert.equal((await ask(bookDevice, BORA, {duration: 30})).status, 403)
    device.owner = AYSE
    assert.equal((await ask(bookDevice, BORA, {duration: 30})).status, 403)
    assert.equal((await ask(releaseBooking, BORA)).status, 403)
    assert.deepEqual(written, [])
})

test('a session without an end has none after a booking either', t => {
    t.mock.timers.enable({apis: ['setTimeout', 'Date']})
    const channels = new ChannelManager()
    let ended = 0
    channels.on('timeout', () => ended++)
    channels.register('forever', {timeout: 1})
    channels.updateTimeout('forever', 15 * MINUTE)
    channels.hold('forever', MINUTE)
    channels.hold('forever', 0)
    t.mock.timers.tick(24 * 60 * MINUTE)
    assert.equal(ended, 0)
})
