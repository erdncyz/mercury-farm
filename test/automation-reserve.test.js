import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import test from 'node:test'
import '../lib/db/api.js'
import groupChanges from '../lib/db/handlers/group/index.js'
import userChanges from '../lib/db/handlers/user/index.js'
import * as autotests from '../lib/units/api/controllers/autotests.js'
import {startFakeMongo} from './fakes/mongo.js'

const MINUTE = 60 * 1000
const AYSE = 'ayse@example.com'
const ADMIN = 'admin@example.com'

const inMinutes = minutes => new Date(Date.now() + minutes * MINUTE)
const user = (email, privilege) => ({
    email, name: email, privilege, settings: {}, group: email, groups: {
        subscribed: ['common'], lock: false, quotas: {
            allocated: {number: 20, duration: 1000 * MINUTE}, consumed: {number: 0, duration: 0}, repetitions: 10
        }
    }
})

/** A farm with free Android phones for everybody. */
const farm = (t, serials) => {
    const common = {
        id: 'common', name: 'Common', class: 'bookable', privilege: 'root', state: 'ready', isActive: true,
        owner: {email: ADMIN, name: 'Admin'}, dates: [{start: inMinutes(-1), stop: inMinutes(9999)}], repetitions: 0,
        duration: 0, devices: serials, users: [ADMIN, AYSE], moderators: []
    }
    const records = startFakeMongo(t, {
        groups: [common],
        devices: serials.map(serial => ({
            serial, platform: 'Android', present: true, ready: true, status: 3, owner: null,
            group: {id: 'common', name: 'Common', class: 'bookable', origin: 'common', originName: 'Common', lock: false}
        })),
        users: [user(ADMIN, 'admin'), user(AYSE, 'user')],
        builds: [],
        teams: []
    })
    groupChanges.init({send() {}}, {send() {}}, new EventEmitter())
    userChanges.init({send() {}}, {send() {}})

    const ask = async(handle, email, query, params = {}) => {
        const answer = {}
        const answered = Promise.withResolvers()
        const done = handle({
            params, query, body: {}, options: {push: {send() {}}}, user: records.users.find(user => user.email === email)
        }, {
            headersSent: false,
            setHeader() {},
            status(code) {
                answer.status = code
                return this
            },
            json(body) {
                this.headersSent = true
                answered.resolve(Object.assign(answer, body))
            }
        })
        await answered.promise
        await done
        return {status: answer.status, description: answer.description, id: answer.group?.id, serials: answer.group?.devices?.map(({serial}) => serial)}
    }
    return {
        ...records,
        find: id => records.groups.find(group => group.id === id),
        reserve: (query, email = AYSE) => ask(autotests.captureDevices, email, {run: 'nightly', timeout: '600', ...query}),
        add: (id, query, email = AYSE) => ask(autotests.addDevices, email, query, {id})
    }
}

test('runs that ask at the same moment never get the same device', async t => {
    const {reserve, add, builds, find} = farm(t, ['a', 'b', 'c', 'd', 'e'])
    const all = async(length, ask) => (await Promise.all(Array.from({length}, ask))).map(({status, serials}) => serials?.join() || status).toSorted()

    assert.deepEqual(await all(2, () => reserve({serials: 'a'})), [409, 'a'])
    assert.deepEqual(await all(2, () => reserve({amount: '1'}).then(run => add(run.id, {amount: '1'}))), ['b,d', 'c,e'])
    assert.deepEqual(await all(2, () => reserve({amount: '1'})), [409, 409])
    assert.deepEqual(builds.map(({id}) => find(id).devices.length), [1, 2, 2])
})

test('a run gets no device that is booked for a time within it, as long as another one is free', async t => {
    const {reserve, groups} = farm(t, ['a', 'b'])
    groups.push({
        id: 'later', name: 'Demo', class: 'once', privilege: 'user', state: 'ready', isActive: false, owner: {email: ADMIN, name: 'Admin'},
        dates: [{start: inMinutes(20), stop: inMinutes(50)}], repetitions: 0, duration: 0, devices: ['a'], users: [ADMIN], moderators: []
    })

    assert.deepEqual((await reserve({amount: '2', timeout: '3600'}, ADMIN)).serials, ['b'])
    assert.equal((await reserve({amount: '1', timeout: '3600'})).status, 409)
    assert.deepEqual((await reserve({serials: 'a', timeout: '3600'})).description, 'Forbidden (device(s) are busy in the required schedule period)')
    assert.deepEqual((await reserve({serials: 'a', timeout: '600'})).serials, ['a'], 'the run is over before')
})

test('a run of a user never has more than two devices, one of an administrator has as many as it needs', async t => {
    const {reserve, add} = farm(t, ['a', 'b', 'c', 'd', 'e', 'f'])
    const most = {status: 400, description: 'Non admins cant use more than 2 devices', id: undefined, serials: undefined}

    assert.deepEqual(await reserve({amount: '3'}), most)
    const run = await reserve({serials: 'a'})
    assert.deepEqual(await add(run.id, {amount: '2'}), most)
    assert.deepEqual((await add(run.id, {serials: ' b,, b '})).serials, ['a', 'b'])
    assert.deepEqual(await add(run.id, {serials: 'c'}), most)

    const {id} = await reserve({serials: 'c,d'}, ADMIN)
    assert.deepEqual((await add(id, {amount: '2'}, ADMIN)).serials, ['c', 'd', 'e', 'f'])
})

test('devices are added only to a run that is going on, and as many as were asked for', async t => {
    const {reserve, add, builds, find, groups} = farm(t, ['a', 'b', 'c'])
    const {id} = await reserve({serials: 'a'}, ADMIN)
    assert.deepEqual(await add(id, {type: 'android'}, ADMIN), {
        status: 400, description: 'Bad Request (amount or serials is required)', id: undefined, serials: undefined
    })
    assert.equal((await add(id, {serials: 'unknown'}, ADMIN)).status, 409)
    assert.deepEqual(builds[0].devices.map(({serial}) => serial), ['a'])
    await add(id, {serials: 'b'}, ADMIN)
    assert.deepEqual(builds[0].devices.map(({serial}) => serial), ['a', 'b'])

    // Released: its record stays as it ended.
    Object.assign(builds[0], {state: 'finished', testResult: 'passed'})
    groups.splice(groups.indexOf(find(id)), 1)
    assert.equal((await add(id, {serials: 'c'}, ADMIN)).status, 404)
    assert.deepEqual([builds[0].state, builds[0].releasedAt], ['finished', null])
})
