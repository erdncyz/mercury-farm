import assert from 'node:assert/strict'
import test from 'node:test'

import {certificateAuthority, isAdminUser} from '../lib/util/ldaputil.js'

const pem = '-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----'

test('reads a CA given as PEM text or as base64', () => {
  assert.equal(certificateAuthority(pem), pem)
  assert.equal(certificateAuthority(Buffer.from(pem).toString('base64')), pem)
})

test('rejects a CA that is not a PEM certificate', () => {
  assert.throws(() => certificateAuthority(Buffer.from('nope').toString('base64')), /not a PEM certificate/)
})

test('matches admin users by username or email, ignoring case and spaces', () => {
  const user = {sAMAccountName: 'JDoe', mail: 'jane.doe@example.com'}

  assert.equal(isAdminUser(user, 'jdoe', 'sAMAccountName', 'jane.doe@example.com'), true)
  assert.equal(isAdminUser(user, ' other , Jane.Doe@example.com ', 'sAMAccountName', 'jane.doe@example.com'), true)
  assert.equal(isAdminUser(user, 'other', 'sAMAccountName', 'jane.doe@example.com'), false)
  assert.equal(isAdminUser(user, '', 'sAMAccountName', 'jane.doe@example.com'), false)
  assert.equal(isAdminUser({uid: ['jdoe']}, 'jdoe', 'uid', 'x@example.com'), true)
})
