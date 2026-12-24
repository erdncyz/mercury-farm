import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import test from 'node:test'
import dbapi from '../lib/db/api.js'
import groupChanges from '../lib/db/handlers/group/index.js'
import userChanges from '../lib/db/handlers/user/index.js'
import {computeGroupDates} from '../lib/util/apiutil.js'
import wireutil from '../lib/wire/util.js'
import {LeaveGroupMessage} from '../lib/wire/wire.js'
import {startFakeMongo} from './fakes/mongo.js'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const NOON = new Date('2026-12-24T12:00:00Z')
const OWNER = {email: 'ayse@example.com', name: 'Ay\u015fe'}

const at = hours => new Date(NOON.getTime() + hours * HOUR)
const group = (id, options) => ({
    id, name: id, class: 'bookable', privilege: 'admin', state: 'ready', isActive: true, owner: OWNER, users: [OWNER.email], moderators: [],
    dates: [{start: at(-1), stop: at(24 * 365)}], repetitions: 0, duration: 0, devices: [], ...options
})

/** The scheduler with these groups. The phone "pixel" belongs to the first of them. */
const schedule = async(t, groups, {class: _class = 'bookable', id} = groups[0]) => {
    t.mock.timers.enable({apis: ['setTimeout', 'Date'], now: NOON})
    // Like Node.js, which does not wait at all when it is told to wait for longer than this.
    const {setTimeout} = globalThis
    t.mock.method(globalThis, 'setTimeout', (task, delay, ...args) => setTimeout(task, delay > 2 ** 31 - 1 ? 1 : delay, ...args))

    const booked = groups.reduce((sum, {duration}) => sum + duration, 0)
    const {devices: [phone], users: [user]} = startFakeMongo(t, {
        groups,
        devices: [{serial: 'pixel', group: {id, name: id, class: _class, origin: groups[0].id, originName: groups[0].id}}],
        users: [{email: OWNER.email, settings: {}, groups: {subscribed: [], quotas: {
            allocated: {number: 5, duration: 100 * DAY}, consumed: {number: groups.length, duration: booked}
        }}}],
        builds: groups.filter(group => group.id === 'run').map(({id}) => ({id})), teams: []
    })
    const messages = new EventEmitter()
    groupChanges.init({send() {}}, {send() {}}, messages)
    userChanges.init({send() {}}, {send() {}})
    await groupChanges.initScheduler()

    const pass = async(time, step = MINUTE) => {
        for (let passed = 0; passed < time; passed += step) {
            t.mock.timers.tick(step)
            for (let turn = 0; turn < 3; turn++) {
                await new Promise(resolve => setImmediate(resolve))
            }
        }
    }
    return {pass, phone, messages, booked: () => user.groups.quotas.consumed.duration / HOUR, find: id => groups.find(group => group.id === id)}
}

test('a booking that is repeated has as many times as asked for', () => {
    const [start, stop] = [at(0), at(1)]
    assert.deepEqual(computeGroupDates({start, stop}, 'daily', 2), [
        {start, stop}, {start: at(24), stop: at(25)}, {start: at(48), stop: at(49)}
    ])
    assert.deepEqual(computeGroupDates({start, stop}, 'once', 0), [{start, stop}])
})

test('a repeated booking has its phone only in its own times', async t => {
    const daily = group('daily', {
        class: 'daily', privilege: 'user', isActive: false, devices: ['pixel'], repetitions: 2, duration: 3 * HOUR,
        dates: computeGroupDates({start: at(1), stop: at(2)}, 'daily', 2)
    })
    const {pass, phone, booked, find} = await schedule(t, [group('home'), daily])
    const seen = []
    for (let hour = 0; hour < 52; hour++) {
        await pass(HOUR)
        const state = `${phone.group.id} ${booked()}`
        if (state !== seen.at(-1)?.[1]) {
            seen.push([hour + 1, state])
        }
    }
    assert.deepEqual(seen, [
        [1, 'daily 3'], [2, 'home 2'], [25, 'daily 2'], [26, 'home 1'], [49, 'daily 1'], [50, 'home 0']
    ])
    assert.equal(find('daily'), undefined)
})

test('the times that passed while Mercury was off are over, and what goes on now goes on', async t => {
    const hourly = repetitions => group('hourly', {
        class: 'hourly', privilege: 'user', devices: ['pixel'], repetitions, duration: (repetitions + 1) * HOUR / 2,
        dates: computeGroupDates({start: at(-2.25), stop: at(-1.75)}, 'hourly', repetitions)
    })
    await t.test('a later time has not begun yet', async t => {
        const later = {...hourly(3), dates: hourly(3).dates.map(({start, stop}) => ({start: new Date(+start + HOUR / 2), stop: new Date(+stop + HOUR / 2)}))}
        const {pass, phone, find} = await schedule(t, [group('home'), later], {class: 'hourly', id: 'hourly'})
        await pass(5 * MINUTE)
        assert.deepEqual([phone.group.id, find('hourly').isActive, find('hourly').repetitions, find('hourly').dates[0].start], ['home', false, 1, at(0.25)])
    })
    await t.test('a later time has begun meanwhile', async t => {
        const {pass, phone, find} = await schedule(t, [group('home'), hourly(3)], {class: 'hourly', id: 'hourly'})
        await pass(5 * MINUTE)
        assert.deepEqual([phone.group.id, find('hourly').isActive, find('hourly').repetitions, phone.group.lifeTime.start], ['hourly', true, 1, at(-0.25)])
        await pass(15 * MINUTE)
        assert.equal(phone.group.id, 'home')
    })
})

test('a booking for in two months does not begin before', async t => {
    const plan = group('plan', {
        class: 'once', privilege: 'user', isActive: false, devices: ['pixel'], duration: HOUR, dates: [{start: at(60 * 24), stop: at(60 * 24 + 1)}]
    })
    const {pass, phone} = await schedule(t, [group('home'), plan])
    await pass(60 * DAY - HOUR, HOUR)
    assert.equal(phone.group.id, 'home')
    await pass(HOUR)
    assert.equal(phone.group.id, 'plan')
})

test('a booking that is not ready yet takes no phone, one that is ready does', async t => {
    const plan = group('plan', {class: 'once', privilege: 'user', isActive: false, dates: [{start: at(-1), stop: at(1)}]})
    const {phone, find} = await schedule(t, [group('home'), plan])
    find('plan').state = 'pending'
    await dbapi.addGroupDevices(await dbapi.getGroup('plan'), ['pixel'])
    assert.equal(phone.group.id, 'home')
    await dbapi.updateUserGroup(await dbapi.getGroup('plan'), {devices: [], duration: 0, state: 'ready'})
    await dbapi.addGroupDevices(await dbapi.getGroup('plan'), ['pixel'])
    assert.equal(phone.group.id, 'plan')
})

test('the group that a phone belongs to goes on when its time is over', async t => {
    const {pass, phone, find} = await schedule(t, [group('home', {devices: ['pixel'], dates: [{start: at(-1), stop: at(1)}]})])
    await pass(2 * HOUR)
    assert.deepEqual([find('home').dates[0].start, find('home').dates[0].stop], [at(1), at(3)])
    assert.deepEqual(phone.group.lifeTime, find('home').dates[0])
})

/** A test run that has the phone for the next minute. */
const run = () => group('run', {
    class: 'once', privilege: 'user', devices: ['pixel'], duration: MINUTE, dates: [{start: at(0), stop: new Date(+NOON + MINUTE)}]
})

test('a run ends in time although somebody asks for its phone every second', async t => {
    const {pass, phone} = await schedule(t, [group('home'), run()], run())
    for (let second = 0; second < 70; second++) {
        // Each of these requests makes a group, finds no phone for it and deletes it.
        groupChanges.treatGroupDeletion(group('asks'))
        await pass(1000, 1000)
    }
    assert.equal(phone.group.id, 'home')
})

test('a run whose time is over keeps its phone as long as the test goes on', async t => {
    for (const isAnnounced of [true, false]) {
        await t.test(isAnnounced ? 'the phone says when it is free' : 'nobody says that the phone is free', async t => {
            const {pass, phone, messages} = await schedule(t, [group('home'), run()], run())
            phone.owner = {email: OWNER.email, group: 'run'}
            await pass(2 * MINUTE + 10 * 1000, 1000)
            // Another run begins. The phone of this one is looked at again, too.
            groupChanges.treatGroupDeletion(group('other'))
            await pass(5000, 1000)
            assert.equal(phone.group.id, 'run')

            phone.owner = null
            if (isAnnounced) {
                messages.emit(wireutil.global, wireutil.global, wireutil.pack(LeaveGroupMessage, {
                    serial: phone.serial, owner: OWNER, reason: 'automation_timeout'
                }))
            }
            await pass(isAnnounced ? 5000 : MINUTE + 5000, 1000)
            assert.equal(phone.group.id, 'home')
        })
    }
})
