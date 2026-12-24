import assert from 'node:assert/strict'
import net from 'node:net'
import test from 'node:test'

import ldap from 'ldapjs'

import {certificateAuthority, InvalidCredentialsError, isAdminUser, login} from '../lib/util/ldaputil.js'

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

const noAccount = {}
const serviceAccount = {dn: 'cn=reader,dc=example,dc=com', credentials: 'reader-pass'}

const ldapOptions = (url, bind, timeout = 1000) => ({
  url,
  timeout,
  bind,
  search: {dn: 'dc=example,dc=com', scope: 'sub', objectClass: 'person', field: 'uid'}
})

const listen = (t, server) => {
  t.after(() => server.close())
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))
}

/** A directory with one user, who signs in with "user-pass". */
async function startDirectory(t, {answersPassword = true} = {}) {
  const directory = ldap.createServer()
  const user = {
    dn: 'uid=test.user,ou=people,dc=example,dc=com',
    attributes: {objectclass: ['top', 'person'], uid: 'test.user', cn: 'Test User'}
  }
  const accept = password => (req, res, next) => {
    if (req.credentials !== password) return next(new ldap.InvalidCredentialsError())
    res.end()
    return next()
  }

  directory.bind(serviceAccount.dn, accept(serviceAccount.credentials))
  directory.bind('ou=people,dc=example,dc=com', answersPassword ? accept('user-pass') : () => {})
  directory.search('dc=example,dc=com', (req, res, next) => {
    if (req.filter.matches(user.attributes)) res.send(user)
    res.end()
    return next()
  })

  return `ldap://127.0.0.1:${await listen(t, directory)}`
}

for (const [name, bind] of [['without a service account', noAccount], ['with a service account', serviceAccount]]) {
  test(`signs in ${name}`, {timeout: 5000}, async t => {
    const url = await startDirectory(t)

    assert.equal((await login(ldapOptions(url, bind), 'test.user', 'user-pass')).cn, 'Test User')
    await assert.rejects(login(ldapOptions(url, bind), 'test.user', 'wrong-pass'), InvalidCredentialsError)
  })

  test(`fails when the directory is down ${name}`, {timeout: 5000}, async t => {
    const server = net.createServer()
    const port = await listen(t, server)
    await new Promise(resolve => server.close(resolve))

    await assert.rejects(login(ldapOptions(`ldap://127.0.0.1:${port}`, bind), 'test.user', 'user-pass'), {code: 'ECONNREFUSED'})
  })

  test(`stops waiting for a connection that never opens ${name}`, {timeout: 5000}, async t => {
    // Accepts the connection but never answers the TLS handshake.
    const port = await listen(t, net.createServer(socket => t.after(() => socket.destroy())))

    t.mock.timers.enable({apis: ['setTimeout']})
    const result = login(ldapOptions(`ldaps://127.0.0.1:${port}`, bind), 'test.user', 'user-pass')
    t.mock.timers.tick(1)
    t.mock.timers.tick(10000)

    await assert.rejects(result, {message: 'connection timeout'})
  })
}

test('does not call the password wrong when the directory never checks it', {timeout: 5000}, async t => {
  const url = await startDirectory(t, {answersPassword: false})

  await assert.rejects(login(ldapOptions(url, noAccount, 50), 'test.user', 'user-pass'), ldap.TimeoutError)
})
