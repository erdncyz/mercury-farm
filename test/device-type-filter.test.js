import assert from 'node:assert/strict'
import test from 'node:test'
import dbapi from '../lib/db/api.js'
import db from '../lib/db/index.js'
import {loadBookableDevicesWithFiltersLock} from '../lib/db/models/all/model.js'
import autotests from '../lib/units/api/controllers/autotests.js'
import groups from '../lib/units/api/controllers/groups.js'

// Just the MongoDB operators the filters use.
const matches = (device, filter) => Object.entries(filter).every(([key, condition]) => {
    if (key === '$and') {
        return condition.every(part => matches(device, part))
    }
    if (key === '$or') {
        return condition.some(part => matches(device, part))
    }
    const value = device[key]
    return Object.entries(condition).every(([operator, expected]) => {
        switch (operator) {
        case '$eq': return (value ?? null) === expected
        case '$ne': return (value ?? null) !== expected
        case '$nin': return !expected.includes(value ?? null)
        case '$exists': return (key in device) === expected
        case '$regex': return new RegExp(expected, condition.$options).test(value ?? '')
        case '$options': return true
        default: throw new Error(`Unknown operator ${operator}`)
        }
    })
})

const DEVICES = [
    {serial: 'pixel', platform: 'Android', manufacturer: 'GOOGLE'},
    {serial: 'old-android', manufacturer: 'SAMSUNG'},
    {serial: 'iphone', platform: 'iOS', manufacturer: 'Apple', ios: true},
    {serial: 'old-iphone', manufacturer: 'Apple'},
    {serial: 'apple-tv', platform: 'tvOS', manufacturer: 'Apple', ios: true},
    {serial: 'tizen-tv', platform: 'Tizen', manufacturer: 'SAMSUNG'},
    {serial: 'lg-tv', platform: 'webOS', manufacturer: 'LG'},
    {serial: 'roku', platform: 'Roku', manufacturer: 'TCL'}
]

/** The serials that the given filters choose. */
const choose = async(t, filters) => {
    let filter
    t.mock.getter(db, 'devices', () => ({
        aggregate: ([{$match}]) => {
            filter = $match.$and.at(-1)
            return {toArray: async() => []}
        },
        updateMany: async() => ({})
    }))
    await loadBookableDevicesWithFiltersLock(['common'], filters, async() => {})
    return DEVICES.filter(device => matches(device, filter)).map(device => device.serial)
}

test('booking by device type never mixes phones and Apple TVs', async t => {
    const booked = type => choose(t, {type})

    assert.deepEqual(await booked('ios'), ['iphone', 'old-iphone'])
    assert.deepEqual(await booked('tvos'), ['apple-tv'])
    assert.deepEqual(await booked('tvOS'), ['apple-tv'])
    assert.deepEqual(await booked('android'), ['pixel', 'old-android'])
    assert.deepEqual(await booked('Tizen'), ['tizen-tv'])
    assert.deepEqual(await booked('webos'), ['lg-tv'])
    assert.deepEqual(await booked('roku'), ['roku'])
})

test('an automation run gets an LG TV or a Roku only by asking for it', async t => {
    let request
    t.mock.method(dbapi, 'addAdminsToGroup', async() => {})
    t.mock.method(groups, 'createGroupFunc', async() => ({id: 'run'}))
    t.mock.method(groups, 'addGroupDevices', async({body}) => {
        request = body
    })
    const captured = async query => {
        await autotests.captureDevices({query: {run: 'nightly', timeout: '600', ...query}, user: {privilege: 'user'}}, {})
        assert.equal(request.isInternal, true)
        return choose(t, request.filters)
    }

    assert.deepEqual(await captured({amount: '1'}), ['pixel', 'old-android', 'iphone', 'old-iphone', 'apple-tv', 'tizen-tv'])
    assert.deepEqual([request.amount, request.needAmount], ['1', undefined])
    assert.deepEqual(await captured({amount: '2', need_amount: 'true', type: 'webos'}), ['lg-tv'])
    assert.deepEqual([request.amount, request.needAmount], ['2', 'true'])
    assert.deepEqual(await captured({amount: '1', type: 'roku'}), ['roku'])
    assert.deepEqual(request.filters.type, 'roku')
})
