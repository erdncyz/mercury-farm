import assert from 'node:assert/strict'
import test from 'node:test'
import {MongoClient} from 'mongodb'
import DbClient from '../lib/db/index.js'
import {migrateAdbKeys} from '../lib/db/adb-keys.js'
import {completeUserAdbKey, insertUserAdbKey, deleteUserAdbKey, lookupUsersByAdbKey} from '../lib/db/models/user/model.js'
import {readAdbKey, writeAdbKey} from '../lib/util/adb-key.js'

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

test('a key that was registered by its fingerprint is completed once', {skip: !url}, async(t) => {
    const client = new MongoClient(url)
    const db = client.db('adb_test_' + crypto.randomUUID())
    t.after(async() => {
        await db.dropDatabase()
        await client.close()
    })
    DbClient.connection = db
    const numbers = start => ({n: {toString: () => start + '5'.repeat(511), bitLength: () => 2048}, e: 65537})
    const [mine, others] = await Promise.all(['c', 'd'].map(start => readAdbKey(writeAdbKey(numbers(start)))))
    const users = db.collection('users')
    await users.insertMany([{email: 'a', adbKeys: [other, {title: 'Mac', fingerprint: mine.fingerprint}]}, {email: 'b'}])
    const keysOf = async email => (await users.findOne({email})).adbKeys

    await completeUserAdbKey(mine.fingerprint, mine.publicKey)
    assert.deepEqual(await keysOf('a'), [other, {title: 'Mac', fingerprint: mine.fingerprint, publicKey: mine.publicKey}])
    assert.equal((await completeUserAdbKey(mine.fingerprint, mine.publicKey)).modifiedCount, 0)
    await assert.rejects(completeUserAdbKey(other.fingerprint, mine.publicKey), /does not match/)
    assert.equal((await completeUserAdbKey(others.fingerprint, others.publicKey)).matchedCount, 0)

    await insertUserAdbKey('b', {title: 'PC', fingerprint: others.fingerprint, publicKey: others.publicKey})
    await insertUserAdbKey('b', {title: 'dialog', fingerprint: 'cc'})
    assert.deepEqual(await keysOf('b'), [
        {title: 'PC', fingerprint: others.fingerprint, publicKey: others.publicKey},
        {title: 'dialog', fingerprint: 'cc'}
    ])
})
