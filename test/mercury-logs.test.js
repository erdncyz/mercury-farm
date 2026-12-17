import test from 'node:test'
import assert from 'node:assert/strict'
import {createLogBuffer, logsHandler, prepareLogs, trimLogs} from '../lib/units/log/mercury.js'

test('limits batches, reserves error capacity, removes secrets and skips debug', async() => {
    const batches = []
    const {record, flush} = createLogBuffer({insertMany: rows => batches.push(rows)})
    record({priority: 1, message: 'debug'})
    for (let i = 0; i < 2000; i++) record({priority: 3, message: 'info'})
    record({priority: 6, message: 'Authorization: Bearer private'})
    record({priority: 7, serial: 'phone', tag: 'provider', message: 'Device worker failed'})
    assert.equal(batches.length, 0)
    await flush()
    await flush()
    assert.equal(batches.length, 1)
    assert.equal(batches[0].length, 153)
    assert.equal(batches[0][150].message, '[redacted]')
    assert.equal(batches[0][151].level, 'FATAL')
    assert.match(batches[0][152].message, /1850/)
})

async function request(collection, privilege, query = {}) {
    const res = {set() {}, sendStatus: code => code, json: value => value}
    return logsHandler(collection)({user: {privilege}, query}, res)
}

test('denies non-admin access and rejects malformed filters before reading logs', async() => {
    for (const role of [undefined, 'user', 'moderator']) assert.equal(await request(null, role), 403)
    for (const query of [{before: 'bad'}, {level: 'DBG'}, {q: ['bad']}, {hours: '999'}, {serial: {$ne: ''}}]) {
        assert.equal(await request(null, 'admin', query), 400)
    }
})

test('retention and searches on MongoDB', {skip: !process.env.MERCURY_TEST_MONGO}, async t => {
    const {MongoClient} = await import('mongodb')
    const client = await MongoClient.connect(process.env.MERCURY_TEST_MONGO)
    const collection = client.db('mercury_test').collection('logs_' + process.pid)
    t.after(async() => {
        await collection.drop()
        await client.close()
    })
    await prepareLogs(collection)
    assert.ok((await collection.indexes()).some(index => index.expireAfterSeconds === 604800))
    const {record, flush} = createLogBuffer(collection)
    for (let i = 0; i < 105; i++) record({priority: 3, serial: 'abc', tag: 'ios', message: 'WDA [12]'})
    record({priority: 6, serial: 'xyz', message: 'Offline'})
    await flush()
    await trimLogs(collection)
    const filter = {q: 'wda [12]', serial: 'abc', source: 'ios', level: 'INFO'}
    const first = await request(collection, 'admin', filter)
    assert.equal(first.rows.length, 100)
    assert.equal(first.more, true)
    const next = await request(collection, 'admin', {...filter, before: first.rows.at(-1).id.toString()})
    assert.equal(next.rows.length, 5)
    assert.equal(next.more, false)
    assert.equal((await request(collection, 'admin', {q: '.*'})).rows.length, 0)
})
