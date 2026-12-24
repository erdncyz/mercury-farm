import assert from 'node:assert/strict'
import test from 'node:test'
import dbapi from '../lib/db/api.js'
import auth from '../lib/units/websocket/middleware/auth.js'
import * as jwtutil from '../lib/util/jwtutil.js'

const SECRET = 'test-secret'

const connect = token => new Promise(resolve => {
    auth({secret: SECRET})({request: {}, handshake: {auth: {token}}}, resolve)
})

test('the page connects again by itself only when the refusal was not about its user', async t => {
    const token = jwtutil.encode({payload: {email: 'user@example.com'}, secret: SECRET, header: {exp: Date.now() + 60_000}})
    const loadUser = t.mock.method(dbapi, 'loadUser', async() => ({email: 'user@example.com'}))
    assert.equal(await connect(token), undefined)

    loadUser.mock.mockImplementation(async() => {
        throw new Error('The database is starting')
    })
    assert.equal((await connect(token)).data.retry, true)

    loadUser.mock.mockImplementation(async() => null)
    assert.equal((await connect(token)).data, undefined)
    assert.equal((await connect('not a token')).data, undefined)
})
