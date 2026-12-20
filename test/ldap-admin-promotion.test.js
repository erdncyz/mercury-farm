import assert from 'node:assert/strict'
import test from 'node:test'

import dbapi from '../lib/db/api.js'
import * as jwtutil from '../lib/util/jwtutil.js'
import {accessTokenAuth} from '../lib/units/api/helpers/securityHandlers.js'

const secret = 'test-secret'
const original = {loadUser: dbapi.loadUser, grantAdmin: dbapi.grantAdmin}

function withUsers(users) {
  const grants = []
  dbapi.loadUser = async(email) => users[email] ?? null
  dbapi.grantAdmin = async(email) => {
    grants.push(email)
    users[email] = {...users[email], privilege: 'admin'}
    return users[email]
  }
  return grants
}

function adminRequest(payload) {
  const jwt = jwtutil.encode({payload, secret, header: {exp: Date.now() + 60_000}})
  return {
    headers: {authorization: `Bearer ${jwt}`},
    options: {secret},
    operationDoc: {tags: ['admin']},
    ip: '127.0.0.1',
  }
}

test.afterEach(() => Object.assign(dbapi, original))

test('promotes an existing user the directory names as admin, before the admin check', async() => {
  const grants = withUsers({'jane@example.com': {email: 'jane@example.com', privilege: 'user'}})
  const req = adminRequest({email: 'jane@example.com', name: 'Jane', privilege: 'admin', ldapAdmin: true})

  assert.equal(await accessTokenAuth(req), true)
  assert.deepEqual(grants, ['jane@example.com'])
  assert.equal(req.user.privilege, 'admin')
})

test('keeps an admin granted in Mercury when the directory does not list them', async() => {
  const grants = withUsers({'ops@example.com': {email: 'ops@example.com', privilege: 'admin'}})
  const req = adminRequest({email: 'ops@example.com', name: 'Ops', privilege: 'user'})

  assert.equal(await accessTokenAuth(req), true)
  assert.deepEqual(grants, [])
  assert.equal(req.user.privilege, 'admin')
})

test('does not promote without the directory claim', async() => {
  const grants = withUsers({'joe@example.com': {email: 'joe@example.com', privilege: 'user'}})
  const req = adminRequest({email: 'joe@example.com', name: 'Joe', privilege: 'admin'})

  await assert.rejects(accessTokenAuth(req), {status: 403})
  assert.deepEqual(grants, [])
})
