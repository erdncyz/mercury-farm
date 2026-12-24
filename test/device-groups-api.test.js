import assert from 'node:assert/strict'
import test from 'node:test'
import dbapi from '../lib/db/api.js'
import {getDeviceBookings, getDeviceGroups} from '../lib/units/api/controllers/devices.js'

const group = (id, type) => ({
    id, name: id, class: type, owner: {email: 'admin@example.com', name: 'Admin'}, devices: ['pixel'], users: [], dates: []
})

const ask = async(handle, serial, query = {}) => {
    const answer = {status: 200}
    await handle({params: {serial}, query, user: {groups: {subscribed: ['common']}}}, {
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

test('the API lists the groups and the bookings of a device', async t => {
    t.mock.method(dbapi, 'loadDevice', async(groups, serial) => groups.includes('common') && serial === 'pixel' ? {serial} : null)
    t.mock.method(dbapi, 'getDeviceGroups', async() => [group('common', 'bookable'), group('sprint', 'once')])

    const all = await ask(getDeviceGroups, 'pixel')
    assert.equal(all.status, 200)
    assert.deepEqual(all.groups.map(({id}) => id), ['common', 'sprint'])

    const booked = await ask(getDeviceBookings, 'pixel', {fields: 'id,class'})
    assert.equal(booked.status, 200)
    assert.deepEqual(booked.bookings, [{id: 'sprint', class: 'once'}])

    for (const handle of [getDeviceGroups, getDeviceBookings]) {
        const {status, success} = await ask(handle, 'unknown')
        assert.deepEqual([status, success], [404, false])
    }
})
