import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtemp, rm} from 'node:fs/promises'
import http from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import dbapi from '../lib/db/api.js'
import db from '../lib/db/index.js'
import storageUnit from '../lib/units/storage/temp.js'
import {encode} from '../lib/util/jwtutil.js'
import logger from '../lib/util/logger.js'
import {freePort} from './fakes/ports.js'

const secret = 'only for this test'
const tokenOf = email => encode({payload: {email, name: 'Somebody'}, secret})
const owner = {email: 'owner@example.com', name: 'Owner', privilege: 'user'}
const worker = {internal: `Internal ${tokenOf(owner.email)}`}

/** The real storage unit, with these functions in place of the database. */
const startStorage = async(t, database = {}) => {
    const saveDir = await mkdtemp(join(tmpdir(), 'storage-access-'))
    t.mock.method(db, 'connect', async() => {})
    for (const [name, answer] of Object.entries({
        touchAccessToken: async() => {},
        loadUser: async email => email === owner.email ? owner : null,
        loadDeviceBySerial: async serial => serial === 'known-serial' ? {serial, owner} : null,
        ...database
    })) {
        t.mock.method(dbapi, name, answer)
    }
    // The unit keeps its server and its clean-up timer to itself.
    const {createServer} = http
    let server
    t.mock.method(http, 'createServer', (...args) => {
        server = createServer(...args)
        return server
    })
    const {setInterval} = globalThis
    t.mock.method(globalThis, 'setInterval', (...args) => setInterval(...args).unref())
    await storageUnit({port: await freePort(), ssid: 'ssid', secret, saveDir, maxFileSize: 1024})
    if (!server.listening) {
        await once(server, 'listening')
    }
    t.after(async() => {
        server.close()
        server.closeAllConnections()
        await rm(saveDir, {recursive: true, force: true})
    })
    const ask = (path, options) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {signal: AbortSignal.timeout(5000), ...options})
    return {
        ask,
        upload: headers => {
            const body = new FormData()
            body.append('file', new Blob(['a file']), 'file.txt')
            return ask('/s/upload/blob', {method: 'POST', body, headers})
        }
    }
}

test('the storage lets nobody in without the token of a user', async t => {
    const {ask, upload} = await startStorage(t)
    for (const [who, headers] of Object.entries({
        'a stranger': {},
        'a stranger who knows the serial number of a device': {channel: 'anything', device: 'known-serial'},
        'a worker without a token': {internal: 'Internal undefined'},
        'a token with another secret': {internal: `Internal ${encode({payload: owner, secret: 'another secret'})}`},
        'somebody who is no user any more': {internal: `Internal ${tokenOf('gone@example.com')}`}
    })) {
        assert.equal((await upload(headers)).status, 401, who)
        assert.equal((await ask('/s/blob/1/file.txt', {headers})).status, 401, who)
    }
})

test('a worker leaves a file that its user can fetch', async t => {
    const {ask, upload} = await startStorage(t)
    const answer = await upload(worker)
    assert.equal(answer.status, 201)
    const {resources} = await answer.json()
    const file = await ask(resources.file.href, {headers: {authorization: `Bearer ${tokenOf(owner.email)}`}})
    assert.equal(file.status, 200)
    assert.equal(await file.text(), 'a file')
})

test('a database that does not answer fails the upload, not the storage', async t => {
    const logged = []
    logger.on('entry', entry => logged.push(entry.message))
    let away = true
    const {upload} = await startStorage(t, {
        loadUser: async() => {
            if (away) {
                throw new Error('connect ECONNREFUSED 10.0.0.5:27017')
            }
            return owner
        }
    })
    const answer = await upload(worker)
    assert.equal(answer.status, 500)
    // Where the database is belongs in the log, not in the answer.
    assert.doesNotMatch(await answer.text(), /10\.0\.0\.5/)
    assert.match(logged.join('\n'), /Could not check who sent a request: .*ECONNREFUSED 10\.0\.0\.5/)
    away = false
    assert.equal((await upload(worker)).status, 201)
})
