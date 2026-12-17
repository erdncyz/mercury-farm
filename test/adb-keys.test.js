import assert from 'node:assert/strict'
import test from 'node:test'
import {MongoClient} from 'mongodb'
import DbClient from '../lib/db/index.js'
import {migrateAdbKeys} from '../lib/db/adb-keys.js'
import {insertUserAdbKey, deleteUserAdbKey, lookupUsersByAdbKey} from '../lib/db/models/user/model.js'

const first = {title: 'first', fingerprint: 'aa'}
const duplicate = {...first, title: 'renamed'}
const other = {title: 'first', fingerprint: 'bb'}

test('migration retains the original title and protects concurrent edits', async() => {
    const original = [first, duplicate, other, first]
    const users = {
        find: () => [{_id: 1, adbKeys: original}, {_id: 2, adbKeys: [first, other]}],
        updateOne(filter, update) {
            assert.deepEqual(filter, {_id: 1, adbKeys: original})
            assert.deepEqual(update, {$set: {adbKeys: [first, other]}})
            return {matchedCount: 1}
        },
        createIndex() {}
    }
    await migrateAdbKeys(users, {warn: assert.fail})
})

const url = process.env.MERCURY_TEST_MONGODB_URL
test('concurrent ADB writes, ownership and repeated migration', {skip: !url}, async(t) => {
    const client = new MongoClient(url)
    const db = client.db('adb_test_' + crypto.randomUUID())
    t.after(async() => {
        await db.dropDatabase()
        await client.close()
    })
    DbClient.connection = db
    const users = db.collection('users')
    await users.insertMany([
        {email: 'a', adbKeys: [first, duplicate, first]},
        {email: 'b'}, {email: 'c', adbKeys: []}, {email: 'd'}
    ])
    await users.updateOne({email: 'b'}, {$set: {adbKeys: [first]}})
    const warnings = []
    await migrateAdbKeys(users, {warn: message => warnings.push(message)})
    assert.equal(warnings.length, 1)
    assert.equal((await lookupUsersByAdbKey('aa')).length, 2)
    await deleteUserAdbKey('b', 'aa')
    await migrateAdbKeys(users, {warn: assert.fail})
    await migrateAdbKeys(users, {warn: assert.fail})
    assert.deepEqual((await users.findOne({email: 'a'})).adbKeys, [first])
    assert.equal(await insertUserAdbKey('b', duplicate), false)
    const writes = await Promise.all(Array.from({length: 20}, (_, i) =>
        insertUserAdbKey('a', {...other, title: String(i)})))
    assert.equal(writes.filter(Boolean).length, 1)
    assert.equal((await users.findOne({email: 'a'})).adbKeys.length, 2)
    await deleteUserAdbKey('a', first.fingerprint)
    assert.deepEqual((await users.findOne({email: 'a'})).adbKeys.map(k => k.fingerprint), ['bb'])
    const claims = await Promise.all(['b', 'c', 'd'].map(email => insertUserAdbKey(email, first)))
    assert.equal(claims.filter(Boolean).length, 1)
    assert.equal((await lookupUsersByAdbKey('aa')).length, 1)
})
