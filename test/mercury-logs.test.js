import test from 'node:test'
import assert from 'node:assert/strict'
import logger from '../lib/util/logger.js'
import {DeviceLogMessage} from '../lib/wire/wire.js'
import {clearLogsHandler, createLogBuffer, logsHandler, prepareLogs, trimLogs} from '../lib/units/log/mercury.js'

test('limits batches, reserves error capacity, removes secrets and skips debug and info', async() => {
    const batches = []
    const {record, flush} = createLogBuffer({insertMany: rows => batches.push(rows)})
    record({priority: 1, message: 'debug'})
    for (let i = 0; i < 2000; i++) record({priority: 3, message: 'info'})
    record({priority: 4, message: 'info'})
    await flush()
    assert.equal(batches.length, 0)
    for (let i = 0; i < 2000; i++) record({priority: 5, message: 'warning'})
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

test('keeps where a problem was logged and its error stack, without secrets or install paths', async() => {
    const rows = []
    const {record, flush} = createLogBuffer({insertMany: batch => rows.push(...batch)})
    logger.on('entry', record)
    const log = logger.createLogger('test')
    log.warn('Input failed: %s', 'boom', new Error('boom', {cause: new Error('socket closed')}))
    log.error(new Error('bare error'))
    log.warn('plain')
    log.warn('Failed: %s', 'x', new Error('password=hunter2'))
    await flush()
    const [input, bare, plain, secret] = rows
    assert.equal(input.message, 'Input failed: boom')
    assert.match(input.origin, /^test\/mercury-logs\.test\.js:\d+$/)
    assert.equal(input.pid, process.pid)
    assert.match(input.details, /^Error: boom\n[^]*Caused by: Error: socket closed/)
    assert.ok(!input.details.includes(process.cwd()))
    assert.equal(bare.message, 'Error: bare error')
    assert.ok(!('details' in plain))
    assert.equal(secret.details, '[redacted]')
})

test('log origin and details survive the wire, and stay optional', () => {
    const entry = {serial: 's', timestamp: 1, priority: 5, tag: 't', pid: 2, message: 'm', identifier: '*'}
    const send = value => DeviceLogMessage.fromBinary(DeviceLogMessage.toBinary(DeviceLogMessage.create(value)))
    const full = send({...entry, origin: 'lib/a.js:1', details: 'Error: m'})
    assert.equal(full.origin, 'lib/a.js:1')
    assert.equal(full.details, 'Error: m')
    assert.equal(send({...entry, origin: undefined}).origin, undefined)
})

async function request(collection, privilege, query = {}) {
    const res = {set() {}, sendStatus: code => code, json: value => value}
    return logsHandler(collection)({user: {privilege}, query}, res)
}

test('denies non-admin access and rejects malformed filters before reading logs', async() => {
    for (const role of [undefined, 'user', 'moderator']) assert.equal(await request(null, role), 403)
    for (const query of [{before: 'bad'}, {level: 'DBG'}, {level: 'INFO'}, {q: ['bad']}, {hours: '999'}, {serial: {$ne: ''}}]) {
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
    for (let i = 0; i < 105; i++) record({priority: 5, serial: 'abc', tag: 'ios', message: 'WDA [12]'})
    record({priority: 6, serial: 'xyz', message: 'Offline'})
    await flush()
    await collection.insertOne({time: new Date(), level: 'INFO', message: 'legacy'})
    await trimLogs(collection)
    const filter = {q: 'wda [12]', serial: 'abc', source: 'ios', level: 'WARN'}
    const first = await request(collection, 'admin', filter)
    assert.equal(first.rows.length, 100)
    assert.equal(first.more, true)
    assert.deepEqual(first.counts, {total: 105, WARN: 105, ERROR: 0, FATAL: 0})
    const errors = await request(collection, 'admin', {level: 'ERROR'})
    assert.equal(errors.rows.length, 1)
    assert.deepEqual(errors.counts, {total: 106, WARN: 105, ERROR: 1, FATAL: 0})
    assert.equal(errors.volume.length, 40)
    assert.equal(errors.volume.reduce((sum, bar) => sum + bar.total, 0), 106)
    assert.equal(errors.volume.reduce((sum, bar) => sum + bar.errors, 0), 1)
    const next = await request(collection, 'admin', {...filter, before: first.rows.at(-1).id.toString()})
    assert.equal(next.rows.length, 5)
    assert.equal(next.more, false)
    assert.deepEqual(next.counts, first.counts)
    assert.equal((await request(collection, 'admin', {q: '.*'})).rows.length, 0)
})

test('summarises levels and a 40-bar volume, newest bucket last', async() => {
    const collection = {
        find: () => ({sort: () => ({limit: () => ({toArray: async() => []})})}),
        aggregate: () => ({toArray: async() => [
            {_id: {level: 'WARN', bucket: 0}, count: 3},
            {_id: {level: 'ERROR', bucket: 39}, count: 2},
            {_id: {level: 'FATAL', bucket: 40}, count: 1}
        ]})
    }
    const result = await request(collection, 'admin', {hours: '1'})
    assert.deepEqual(result.counts, {total: 6, WARN: 3, ERROR: 2, FATAL: 1})
    assert.equal(result.volume.length, 40)
    assert.deepEqual(result.volume[0], {total: 3, errors: 0})
    assert.deepEqual(result.volume[39], {total: 3, errors: 3})
})

test('clearing all logs requires an admin and explicit confirmation', async() => {
    const calls = []
    const clear = clearLogsHandler({deleteMany: filter => {
        calls.push(filter)
        return {deletedCount: 42}
    }})
    const res = {set() {}, sendStatus: code => code, json: value => value}
    const run = (privilege, confirmAll, query = {}) => clear({user: {privilege}, body: {confirmAll}, query}, res)
    assert.equal(await run('user', true), 403)
    assert.equal(await run('admin', undefined), 400)
    assert.equal(await run('admin', 'true'), 400)
    assert.equal(await run('admin', true, {level: 'WARN'}), 400)
    assert.deepEqual(calls, [])
    assert.deepEqual(await run('admin', true), {deletedCount: 42})
    assert.deepEqual(calls, [{}])
})
