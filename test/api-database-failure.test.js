import assert from 'node:assert/strict'
import {once} from 'node:events'
import http from 'node:http'
import test from 'node:test'
import express from 'express'
import dbapi from '../lib/db/api.js'
import {auth} from '../lib/units/api/auth.js'
import {encode} from '../lib/util/jwtutil.js'

const secret = 'only for this test'
const sessionToken = email => encode({payload: {email, name: 'Somebody'}, secret})
const user = email => ({email, privilege: 'user'})

/** The login check of the API, with these functions in place of the database. */
const startApi = async(t, database) => {
    for (const [name, answer] of Object.entries({touchAccessToken: async() => {}, ...database})) {
        t.mock.method(dbapi, name, answer)
    }
    const app = express()
    app.use(auth({secret}))
    app.use((req, res) => res.json({user: req.user.email}))
    const server = http.createServer(app).listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => {
        server.close()
        server.closeAllConnections()
    })
    return async token => {
        const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/devices`, {
            headers: {authorization: `Bearer ${token}`},
            signal: AbortSignal.timeout(5000)
        })
        return {status: response.status, body: await response.json()}
    }
}

test('a database that does not answer fails the request, not the API', async t => {
    let away = true
    const database = answer => async value => {
        if (away) {
            throw new Error('connect ECONNREFUSED 10.0.0.5:27017')
        }
        return answer(value)
    }
    const ask = await startApi(t, {
        loadAccessTokenById: database(id => id === 'knowntoken' ? {jwt: sessionToken('known@example.com')} : null),
        loadUser: database(user)
    })
    for (const token of ['knowntoken', sessionToken('known@example.com')]) {
        // Where the database is stays in the log.
        assert.deepEqual(await ask(token), {status: 500, body: {success: false, description: 'Internal Server Error'}})
    }
    away = false
    assert.deepEqual(await ask('knowntoken'), {status: 200, body: {user: 'known@example.com'}})
    assert.deepEqual(await ask('unknowntoken'), {status: 401, body: {message: 'Unknown token'}})
})

test('a new user who cannot be saved does not keep everybody else out', async t => {
    const users = new Map([['known@example.com', user('known@example.com')]])
    let away = true
    const ask = await startApi(t, {
        loadUser: async email => users.get(email) ?? null,
        saveUserAfterLogin: async({email}) => {
            if (away) {
                throw new Error('connect ECONNREFUSED 10.0.0.5:27017')
            }
            users.set(email, user(email))
        }
    })
    assert.equal((await ask(sessionToken('new@example.com'))).status, 500)
    assert.equal((await ask(sessionToken('known@example.com'))).status, 200)
    away = false
    assert.equal((await ask(sessionToken('new@example.com'))).status, 200)
})
