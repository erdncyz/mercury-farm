import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import test from 'node:test'
import dbapi from '../lib/db/api.js'
import db from '../lib/db/index.js'
import groupChanges from '../lib/db/handlers/group/index.js'
import DeviceModel from '../lib/db/models/device/index.js'
import wireutil from '../lib/wire/util.js'
import {WireRouter} from '../lib/wire/router.js'
import {GroupUserChangeMessage, LeaveGroupMessage, UngroupMessage} from '../lib/wire/wire.js'

const AYSE = 'ayse@example.com'
const DEVICES = {
    free: {channel: 'solo-free', group: {id: 'team'}, owner: null},
    taken: {channel: 'solo-taken', group: {id: 'team'}, owner: {email: AYSE}},
    booked: {channel: 'solo-booked', group: {id: 'sprint'}, owner: null}
}
// It also counts a device that is no longer there.
const TEAM = {id: 'team', class: 'bookable', isActive: true, devices: ['free', 'taken', 'booked', 'gone'], users: [AYSE]}

const listen = t => {
    const told = []
    const released = []
    const channelRouter = new EventEmitter()
    const pages = new WireRouter()
        .on(GroupUserChangeMessage, (_, {users, isAdded, id, devices}) => told.push({users, isAdded, id, devices}))
        .handler()
    const device = new WireRouter()
        .on(UngroupMessage, channel => released.push(channel))
        .handler()
    groupChanges.init({send: ([channel, data]) => device(channel, data)}, {send: ([channel, data]) => pages(channel, data)}, channelRouter)
    t.mock.method(dbapi, 'loadDeviceBySerial', async serial => DEVICES[serial] || null)
    return {told, released, channelRouter}
}

test('an open page hears that its user is in a group from now on', async t => {
    const {told, released} = listen(t)
    await groupChanges.treatGroupUsersChange(TEAM, [AYSE], true)
    assert.deepEqual(told, [{users: [AYSE], isAdded: true, id: 'team', devices: ['free', 'taken']}])
    assert.deepEqual(released, [])
})

test('who leaves a group gives back its devices, and an open page hears of it', async t => {
    const {told, released, channelRouter} = listen(t)
    const change = groupChanges.treatGroupUsersChange(TEAM, [AYSE], false)
    while (!released.length) {
        await new Promise(resolve => setImmediate(resolve))
    }
    assert.deepEqual([released, told], [['solo-taken'], []])

    channelRouter.emit(wireutil.global, wireutil.global, wireutil.pack(LeaveGroupMessage, {serial: 'taken', owner: {email: AYSE}}))
    await change
    assert.deepEqual(told, [{users: [AYSE], isAdded: false, id: 'team', devices: ['free', 'taken']}])
    assert.equal(channelRouter.listenerCount(wireutil.global), 0)
})

test('a device that was away for long is forgotten, but not what people entered for it', async t => {
    const queries = []
    t.mock.getter(db, 'groups', () => ({
        find: () => ({toArray: async() => [{id: 'common', privilege: 'root'}]}),
        distinct: async(field, {id}) => id.$ne === 'common' && field === 'devices' ? ['in-a-team'] : assert.fail()
    }))
    t.mock.getter(db, 'devices', () => ({
        find: query => {
            queries.push(query)
            return {project: () => ({toArray: async() => []})}
        }
    }))
    await DeviceModel.getDeadDevice(60_000)

    const [{presenceChangedAt, ...query}] = queries
    const empty = {$in: [null, '']}
    assert.deepEqual(query, {
        present: false, serial: {$nin: ['in-a-team']},
        displayName: empty, place: empty, storageId: empty, adbPort: empty, notes: empty
    })
    assert.ok(Math.abs(Date.now() - 60_000 - presenceChangedAt.$lt) < 5000)
})
