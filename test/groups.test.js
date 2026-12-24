import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import test from 'node:test'
import _ from 'lodash'
import dbapi from '../lib/db/api.js'
import groupChanges from '../lib/db/handlers/group/index.js'
import userChanges from '../lib/db/handlers/user/index.js'
import {addOriginGroupDevices, deleteDevice, removeOriginGroupDevices} from '../lib/units/api/controllers/devices.js'
import * as groups from '../lib/units/api/controllers/groups.js'
import * as teams from '../lib/units/api/controllers/teams.js'
import * as fakegroup from '../lib/util/fakegroup.js'
import {WireRouter} from '../lib/wire/router.js'
import {GroupChangeMessage} from '../lib/wire/wire.js'
import {startFakeMongo} from './fakes/mongo.js'

const HOUR = 60 * 60 * 1000
const ADMIN = 'admin@example.com'
const OTHER_ADMIN = 'other-admin@example.com'
const AYSE = 'ayse@example.com'
const BORA = 'bora@example.com'

const inHours = hours => new Date(Date.now() + hours * HOUR)
const user = (email, privilege, subscribed, {hours = 10, booked = 0} = {}) => ({
    email, name: email, privilege, settings: {}, group: email, groups: {
        subscribed, lock: false, quotas: {
            allocated: {number: 5, duration: hours * HOUR}, consumed: {number: 0, duration: booked * HOUR}, repetitions: 10
        }
    }
})
const group = (id, options) => ({
    id, name: `Name of ${id}`, class: 'bookable', privilege: 'admin', state: 'ready', isActive: true, owner: {email: ADMIN, name: 'Admin'},
    dates: [{start: inHours(-1), stop: inHours(24)}], repetitions: 0, duration: 0, devices: [], users: [ADMIN], moderators: [], ...options
})
const booking = (id, [start, stop], options) => group(id, {
    class: 'once', privilege: 'user', owner: {email: AYSE, name: 'Ay\u015fe'}, users: [AYSE], dates: [{start: inHours(start), stop: inHours(stop)}], ...options
})
const device = (serial, origin, current = origin) => ({
    serial, group: {..._.pick(current, ['id', 'name', 'owner', 'class', 'repetitions']), lifeTime: current.dates[0], origin: origin.id, originName: origin.name, lock: false}
})

/**
 * A farm with a group for everybody and one for a room, whose only phone "roku" is. Ayse has booked the phone
 * "booked" from the group for everybody and is using it right now.
 */
const farm = t => {
    const common = group('common', {privilege: 'root', users: [ADMIN, AYSE, BORA], devices: ['free', 'booked', 'spare']})
    const room = group('room', {devices: ['roku'], users: [ADMIN]})
    const now = booking('now', [-1, 1], {devices: ['booked'], duration: 2 * HOUR})
    const records = startFakeMongo(t, {
        groups: [common, room, now],
        devices: [device('free', common), device('booked', common, now), device('spare', common), device('roku', room)],
        users: [
            user(ADMIN, 'admin', ['common', 'room']), user(OTHER_ADMIN, 'admin', []),
            user(AYSE, 'user', ['common', 'now'], {booked: 2}), user(BORA, 'user', ['common'])
        ],
        teams: []
    })

    const told = []
    const page = new WireRouter().on(GroupChangeMessage, (_channel, {group}) => told.push(group)).handler()
    const pushdev = {send: ([channel, data]) => page(channel, data)}
    groupChanges.init({send() {}}, pushdev, new EventEmitter())
    userChanges.init({send() {}}, {send() {}})

    const ask = async(handle, email, {id, body = {}, ...params} = {}) => {
        const answers = []
        const answered = Promise.withResolvers()
        await handle({params: {id, ...params}, query: {}, body, user: records.users.find(user => user.email === email), options: {push: {send() {}}}}, {
            get headersSent() {
                return answers.length > 0
            },
            setHeader() {},
            status(code) {
                this.code = code
                return this
            },
            json(answer) {
                answers.push(answer)
                answered.resolve({status: this.code, ...answer})
            }
        })
        return answered.promise
    }
    return {
        ...records, told, ask,
        groupOf: serial => _.pick(records.devices.find(device => device.serial === serial).group, ['id', 'name', 'origin', 'originName']),
        find: id => records.groups.find(group => group.id === id),
        quota: email => records.users.find(user => user.email === email).groups.quotas.consumed
    }
}

test('a device that is moved is in its new group at once, a booked one after its booking', async t => {
    const {ask, groupOf, find} = farm(t)
    find('room').users.push(AYSE)
    const {status} = await ask(addOriginGroupDevices, ADMIN, {id: 'room', body: {serials: 'free,booked'}})

    const room = {id: 'room', name: 'Name of room', origin: 'room', originName: 'Name of room'}
    assert.equal(status, 200)
    assert.deepEqual(groupOf('free'), room)
    assert.deepEqual(groupOf('booked'), {...room, id: 'now', name: 'Name of now'})

    await ask(groups.deleteGroups, AYSE, {body: {ids: 'now'}})
    assert.deepEqual(groupOf('booked'), room)
})

test('a device moves only to a group that whoever has booked it is in', async t => {
    const {ask, groupOf} = farm(t)
    assert.equal((await ask(addOriginGroupDevices, ADMIN, {id: 'room', body: {serials: 'booked'}})).status, 403)
    assert.equal(groupOf('booked').origin, 'common')
})

test('a deleted group gives its devices back and is in no team anymore', async t => {
    const {ask, groupOf, find, teams} = farm(t)
    teams.push({id: 'team', groups: ['room', 'common'], users: []})
    assert.equal((await ask(groups.deleteGroups, OTHER_ADMIN, {body: {ids: 'room'}})).status, 200)
    assert.deepEqual([find('room'), teams[0].groups], [undefined, ['common']])
    assert.deepEqual([groupOf('roku').id, groupOf('roku').origin], ['common', 'common'])
})

test('groups are deleted together, also when some of them are over already', async t => {
    const {ask, find, groups: all} = farm(t)
    all.push(booking('plan', [2, 4]))
    const end = async ids => (await ask(groups.deleteGroups, AYSE, {body: {ids}})).status

    assert.equal(await end('over,now'), 200)
    assert.equal(await end('over,now'), 404)
    assert.equal(await end('common,plan'), 403, 'one of them is not hers')
    assert.deepEqual([find('now'), find('plan'), find('common').id], [undefined, undefined, 'common'])
})

test('a new name of a group is on its devices, too', async t => {
    const {ask, groupOf} = farm(t)
    await ask(groups.updateGroup, ADMIN, {id: 'common', body: {name: 'Everybody'}})
    assert.deepEqual([groupOf('free').name, groupOf('free').originName], ['Everybody', 'Everybody'])
    assert.deepEqual([groupOf('booked').name, groupOf('booked').originName], ['Name of now', 'Everybody'])
})

test('a booking gets only devices that its owner may book, and says which are taken at that time', async t => {
    const {ask, find, groupOf, quota, groups: all} = farm(t)
    all.push(booking('plan', [0.5, 2.5], {state: 'pending', isActive: false, owner: {email: BORA, name: 'Bora'}, users: [BORA]}))

    assert.equal((await ask(groups.addGroupDevices, BORA, {id: 'plan', body: {serials: 'roku'}})).status, 404)
    assert.equal((await ask(groups.addGroupDevices, ADMIN, {id: 'plan', body: {serials: 'roku'}})).status, 404)

    const {status, conflicts} = await ask(groups.addGroupDevices, BORA, {id: 'plan', body: {serials: 'free,booked'}})
    assert.equal(status, 409)
    assert.deepEqual(conflicts.map(({devices, group, date}) => [devices, group, date.stop]), [
        [['booked'], 'Name of now', find('now').dates[0].stop]
    ])
    assert.deepEqual(find('plan').devices, [])

    assert.equal((await ask(groups.addGroupDevices, BORA, {id: 'plan'})).status, 200)
    assert.deepEqual([find('plan').devices, quota(BORA).duration], [['free', 'spare'], 4 * HOUR])
    assert.equal(groupOf('free').id, 'common', 'a booking that has not begun has no devices yet')
})

test('devices that are added to a running booking are for its users at once, and free again when they are taken out', async t => {
    const {ask, groupOf, quota} = farm(t)
    assert.equal((await ask(groups.addGroupDevices, AYSE, {id: 'now', body: {serials: 'free'}})).status, 200)
    assert.deepEqual([groupOf('free').id, quota(AYSE).duration], ['now', 4 * HOUR])
    assert.equal((await ask(groups.removeGroupDevices, AYSE, {id: 'now', body: {serials: 'free'}})).status, 200)
    assert.deepEqual([groupOf('free').id, quota(AYSE).duration], ['common', 2 * HOUR])
})

test('a booking outlives a quota that is reached, a run of automations that gets no devices does not', async t => {
    const {ask, find, quota, groups: all} = farm(t)
    all.push(booking('plan', [2, 11]))
    const {status, description} = await ask(groups.addGroupDevices, AYSE, {id: 'plan', body: {serials: 'free'}})
    assert.deepEqual([status, description], [403, 'Forbidden (groups duration quota is reached)'])
    assert.ok(find('plan'))
    assert.equal(quota(AYSE).duration, 2 * HOUR)

    const run = {amount: 5, needAmount: true, isInternal: true, filters: {}}
    t.mock.method(dbapi, 'loadBookableDevicesWithFiltersLock', async(_groups, _filters, add) => add([{serial: 'free'}]))
    assert.equal((await ask(groups.addGroupDevices, AYSE, {id: 'now', body: run})).status, 409)
    assert.ok(find('now'), 'a run that is going on keeps its devices')
    assert.equal((await ask(groups.addGroupDevices, AYSE, {id: 'plan', body: run})).status, 409)
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(find('plan'), undefined)
})

test('the times of a booking with devices can be changed as far as the quota goes', async t => {
    const {ask, find, quota, groups: all} = farm(t)
    all.push(booking('plan', [2, 4], {state: 'pending', isActive: false, devices: ['free'], duration: 2 * HOUR}))
    quota(AYSE).duration = 4 * HOUR
    const change = async(start, stop) => {
        const body = {startTime: inHours(start).toISOString(), stopTime: inHours(stop).toISOString()}
        const {status} = await ask(groups.updateGroup, AYSE, {id: 'plan', body})
        const hours = ms => Math.round(ms / HOUR)
        return [status, hours(find('plan').dates[0].stop - Date.now()), hours(quota(AYSE).duration)]
    }
    assert.deepEqual(await change(2, 8), [200, 8, 8])
    assert.deepEqual(await change(2, 13), [403, 8, 8])
    assert.deepEqual(await change(2, 3), [200, 3, 3])
})

test('a group that may not be created does not exist', async t => {
    const {ask, quota, groups: all} = farm(t)
    const {status, description} = await ask(groups.createGroup, BORA, {body: {name: 'Mine', class: 'bookable'}})
    assert.deepEqual([status, description], [403, 'Forbidden (unauthorized class)'])
    assert.deepEqual([all.length, quota(BORA).number], [3, 0])

    assert.equal((await ask(groups.createGroup, BORA, {body: {name: 'Mine'}})).status, 201)
    assert.deepEqual([all.at(-1).name, quota(BORA).number], ['Mine', 1])
})

test('groups that begin and end at the same moment are counted right, and nobody gets more than allowed', async t => {
    const {ask, quota} = farm(t)
    const create = () => ask(groups.createGroup, BORA, {body: {name: 'Mine'}})
    const end = id => ask(groups.deleteGroups, BORA, {body: {ids: id}})
    const statuses = async answers => (await Promise.all(answers)).map(({status}) => status).toSorted()

    let {group: {id}} = await create()
    for (let round = 0; round < 10; round++) {
        const [next] = await Promise.all([create(), end(id)])
        assert.equal(next.status, 201)
        id = next.group.id
    }
    assert.equal(quota(BORA).number, 1)
    assert.deepEqual(await statuses([end(id), end(id)]), [200, 404])
    assert.equal(quota(BORA).number, 0)

    assert.deepEqual(await statuses(Array.from({length: 7}, create)), [201, 201, 201, 201, 201, 403, 403])
    assert.equal(quota(BORA).number, 5)
})

test('runs that begin at the same moment stay with every administrator', async t => {
    const {find, users, groups: all} = farm(t)
    const runs = ['run-1', 'run-2', 'run-3']
    all.push(...runs.map(id => booking(id, [0, 1])))
    await Promise.all(runs.map(id => dbapi.addAdminsToGroup(id)))

    const subscribed = email => users.find(user => user.email === email).groups.subscribed
    assert.deepEqual([subscribed(ADMIN), subscribed(OTHER_ADMIN)], [['common', 'room', ...runs], runs])
    assert.deepEqual(runs.map(id => find(id).users), runs.map(() => [AYSE, ADMIN, OTHER_ADMIN]))
})

test('changes of one booking at the same moment all count', async t => {
    const {ask, find, groupOf, quota, groups: all, devices} = farm(t)
    const plan = booking('plan', [2, 4], {state: 'pending', isActive: false, devices: ['free', 'spare', 'booked'], duration: 6 * HOUR})
    all.push(plan)
    Object.assign(quota(AYSE), {number: 2, duration: 8 * HOUR})
    const answers = await Promise.all([
        ask(groups.removeGroupDevices, AYSE, {id: 'plan', body: {serials: 'free'}}),
        ask(groups.updateGroup, AYSE, {id: 'plan', body: {stopTime: new Date(plan.dates[0].start.getTime() + HOUR).toISOString()}}),
        ask(groups.removeGroupDevices, AYSE, {id: 'plan', body: {serials: 'spare'}})
    ])
    assert.deepEqual(answers.map(({status}) => status), [200, 200, 200])
    assert.deepEqual([find('plan').devices, find('plan').duration, quota(AYSE).duration], [['booked'], HOUR, 3 * HOUR])

    // An administrator deletes one phone from the farm while the booking gets another one.
    Object.assign(devices.find(({serial}) => serial === 'spare'), {present: false, owner: null})
    await ask(groups.addGroupDevices, AYSE, {id: 'plan', body: {serials: 'spare'}})
    const [deleted] = await Promise.all([
        ask(deleteDevice, ADMIN, {serial: 'spare'}), ask(groups.addGroupDevices, AYSE, {id: 'plan', body: {serials: 'free'}})
    ])
    assert.equal(deleted.status, 200)
    assert.deepEqual([find('plan').devices, find('plan').duration, quota(AYSE).duration], [['booked', 'free'], 2 * HOUR, 4 * HOUR])
    assert.equal(groupOf('free').id, 'common')
})

test('the time of a booking that ends while it is changed is given back once', async t => {
    const {ask, find, quota, groups: all} = farm(t)
    const [serials, times] = [{serials: 'free'}, {stopTime: inHours(3).toISOString()}]
    const changes = [
        [groups.addGroupDevices, serials], [groups.removeGroupDevices, {serials: 'booked'}], [groups.updateGroup, times],
        [groups.updateGroup, {stopTime: inHours(6).toISOString()}]
    ]
    for (const [handle, body] of changes) {
        const statuses = new Set()
        for (let wait = 0; wait < 60; wait++) {
            all.push(booking('plan', [2, 4], {state: 'pending', isActive: false, devices: ['booked'], duration: 2 * HOUR}))
            Object.assign(quota(AYSE), {number: 2, duration: 4 * HOUR})
            const answer = ask(handle, AYSE, {id: 'plan', body})
            for (let turn = 0; turn < wait; turn++) await null
            // The groups engine ends it: that is another process.
            await dbapi.deleteUserGroup('plan')
            statuses.add((await answer).status)
            assert.deepEqual([find('plan'), quota(AYSE).number, quota(AYSE).duration], [undefined, 1, 2 * HOUR], `${handle.name} ${wait}`)
        }
        assert.deepEqual([...statuses].toSorted(), [200, 404], handle.name)
    }
})

test('a device that joins a repeated booking just when one of its times is over counts once', async t => {
    const {ask, find, quota, groups: all} = farm(t)
    const plan = booking('plan', [2, 3], {class: 'daily', repetitions: 1, state: 'pending', isActive: false})
    plan.dates.unshift({start: inHours(-22), stop: inHours(-21)})
    all.push(plan)
    Object.assign(quota(AYSE), {number: 2, duration: 2 * HOUR})

    // The groups engine is another process: it has read the booking while no device was in it.
    const read = structuredClone(plan)
    assert.equal((await ask(groups.addGroupDevices, AYSE, {id: 'plan', body: {serials: 'free'}})).status, 200)
    const {duration} = find('plan')
    assert.ok(duration > 0)
    assert.equal(await dbapi.updateUserGroup(read, {dates: read.dates.slice(1), duration: 0}), null)
    assert.deepEqual([find('plan').duration, quota(AYSE).duration], [duration, 2 * HOUR + duration])
})

test('a device that was taken out of a booking just when it began is free again after it', async t => {
    const {ask, groupOf, groups: all} = farm(t)
    const plan = booking('plan', [0, 1], {state: 'ready', isActive: false, devices: ['free', 'spare'], duration: 2 * HOUR})
    all.push(plan)
    // The groups engine begins the booking and gives it the devices that were in it a moment ago.
    const begins = structuredClone({...plan, isActive: true})
    assert.equal((await ask(groups.removeGroupDevices, AYSE, {id: 'plan', body: {serials: 'free'}})).status, 200)
    await groupChanges.doUpdateDevicesCurrentGroup(begins, begins.devices)
    assert.deepEqual(['free', 'spare'].map(serial => groupOf(serial).id), ['plan', 'plan'])

    await dbapi.deleteUserGroup('plan')
    assert.deepEqual(['free', 'spare'].map(serial => groupOf(serial).id), ['common', 'common'])
})

test('a group can also be created by a command, where no page is told about it', async t => {
    const {find, quota} = farm(t)
    userChanges.init()
    groupChanges.init()
    assert.equal(find(await fakegroup.generate()).owner.email, ADMIN)
    assert.equal(quota(ADMIN).number, 1)
})

test('only who looks after a group may change it, administrators look after all, and an unknown one gets an answer', async t => {
    const {ask, find} = farm(t)
    const changes = [
        [groups.addGroupUsers, {emails: BORA}], [groups.removeGroupUsers, {emails: BORA}],
        [groups.addGroupModerator, {}, {email: BORA}], [groups.removeGroupModerator, {}, {email: BORA}],
        [groups.addGroupDevices, {serials: 'free'}], [groups.removeGroupDevices, {serials: 'free'}],
        [groups.updateGroup, {name: 'New'}], [groups.getGroupUsers]
    ]
    for (const [handle, body, params] of changes) {
        assert.equal((await ask(handle, OTHER_ADMIN, {id: 'unknown', body, ...params})).status, 404, handle.name)
        assert.equal((await ask(handle, OTHER_ADMIN, {id: 'now', body, ...params})).status, 200, handle.name)
    }
    for (const handle of [addOriginGroupDevices, removeOriginGroupDevices]) {
        assert.equal((await ask(handle, OTHER_ADMIN, {id: 'unknown', body: {serials: 'free'}})).status, 404)
    }

    find('now').users.push(BORA)
    for (const [handle, body, params] of changes.slice(0, -1)) {
        assert.equal((await ask(handle, BORA, {id: 'now', body, ...params})).status, 403, handle.name)
    }
    assert.equal((await ask(groups.addGroupUsers, ADMIN, {id: 'room', body: {emails: 'nobody@example.com'}})).status, 404)
    assert.equal((await ask(groups.addGroupUsers, ADMIN, {id: 'room', body: {emails: `nobody@example.com,${AYSE}`}})).status, 207)
    assert.deepEqual(find('room').users, [ADMIN, AYSE])
})

test('open pages hear who is in a group and who looks after it', async t => {
    const {ask, told} = farm(t)
    const last = () => _.pick(told.at(-1), ['id', 'users', 'moderators'])
    await ask(groups.addGroupUsers, ADMIN, {id: 'room', body: {emails: AYSE}})
    assert.deepEqual(last(), {id: 'room', users: [ADMIN, AYSE], moderators: []})
    await ask(groups.addGroupModerator, ADMIN, {id: 'room', email: AYSE})
    assert.deepEqual(last(), {id: 'room', users: [ADMIN, AYSE], moderators: [AYSE]})
    await ask(groups.removeGroupModerator, ADMIN, {id: 'room', email: AYSE})
    assert.deepEqual(last(), {id: 'room', users: [ADMIN, AYSE], moderators: []})
    await ask(groups.removeGroupUsers, ADMIN, {id: 'room', body: {emails: AYSE}})
    assert.deepEqual(last(), {id: 'room', users: [ADMIN], moderators: []})
})

test('an update puts devices and lists right that earlier versions left behind', async t => {
    const {devices, find, groupOf} = farm(t)
    Object.assign(devices.find(({serial}) => serial === 'spare').group, {origin: 'room', originName: 'Name of room'})
    Object.assign(devices.find(({serial}) => serial === 'free').group, {origin: 'deleted', originName: 'Name of a deleted one'})
    find('common').devices = ['vanished', 'booked']
    await dbapi.settleDevices()

    assert.deepEqual([groupOf('spare').id, groupOf('free').id, groupOf('free').origin, groupOf('booked').id], ['room', 'common', 'common', 'now'])
    assert.deepEqual([find('common').devices, find('room').devices, find('now').devices], [['booked', 'free'], ['roku', 'spare'], ['booked']])
})

test('an update counts the groups of every user again, which earlier versions could count wrongly', async t => {
    const {quota, users} = farm(t)
    Object.assign(quota(AYSE), {number: 4, duration: 7 * HOUR})
    users.push({email: 'old@example.com', settings: {}})
    await dbapi.settleQuotas()
    assert.deepEqual([ADMIN, AYSE, BORA].map(quota), [
        {number: 2, duration: 0}, {number: 1, duration: 2 * HOUR}, {number: 0, duration: 0}
    ])
})

test('teams give their users the groups, and an unknown team gets one answer', async t => {
    const {ask, find} = farm(t)
    const {team} = await ask(teams.createTeam, ADMIN, {body: {name: 'Testers', groups: ['room']}})
    await ask(teams.updateTeam, ADMIN, {id: team.id, body: {users: [BORA]}})
    assert.deepEqual(find('room').users, [ADMIN, BORA])
    await ask(teams.removeUserFromTeam, ADMIN, {id: team.id, email: BORA})
    assert.deepEqual(find('room').users, [ADMIN])

    for (const handle of [teams.getTeamById, teams.updateTeam, teams.removeUserFromTeam, teams.removeGroupFromTeam, teams.deleteTeam]) {
        assert.equal((await ask(handle, ADMIN, {id: 'unknown', email: BORA, group: 'room'})).status, 400)
    }
})
