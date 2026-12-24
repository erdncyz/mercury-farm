import assert from 'node:assert/strict'
import test from 'node:test'
import '../lib/db/api.js'
import UserModel from '../lib/db/models/user/index.js'
import {grantAdmin, revokeAdmin} from '../lib/units/api/controllers/users.js'
import * as apiutil from '../lib/util/apiutil.js'

const ME = 'admin@example.com'
const OTHER = 'other@example.com'

/** What the API answers an admin who asks for this. */
const ask = async(handle, email) => {
    const answer = {}
    await handle({user: {email: ME, privilege: apiutil.ADMIN}, params: {email}}, {
        setHeader() {},
        status(code) {
            answer.status = code
            return this
        },
        json(body) {
            answer.description = body.description
        }
    })
    return answer
}

test('an admin takes the rights of another admin, never their own: one admin is always left', async t => {
    const revoked = t.mock.method(UserModel, 'revokeAdmin', async email => ({email, privilege: apiutil.USER}))

    assert.deepEqual(await ask(revokeAdmin, ME), {
        status: 403,
        description: 'Forbidden (you cannot revoke your own admin privilege)'
    })
    assert.equal(revoked.mock.callCount(), 0)

    assert.deepEqual(await ask(revokeAdmin, OTHER), {status: 200, description: 'Revoke admin for user'})
    assert.deepEqual(revoked.mock.calls.map(call => call.arguments), [[OTHER]])
})

test('admin rights that cannot be saved are answered, not left open', async t => {
    for (const [name, handle] of Object.entries({grantAdmin, revokeAdmin})) {
        t.mock.method(UserModel, name, async() => {
            throw new Error('connect ECONNREFUSED')
        })
        assert.equal((await ask(handle, OTHER)).status, 500)
    }
})
