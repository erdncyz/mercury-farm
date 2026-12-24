import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {lstatSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import test from 'node:test'

const projectRoot = path.resolve(import.meta.dirname, '..')
const script = path.join(projectRoot, 'scripts', 'auth-config.sh')

function makeConfig(contents = 'MERCURY_DOMAIN=localhost\nAUTH_MODE=mock\n') {
  const root = mkdtempSync(path.join(tmpdir(), 'mercury-auth-test-'))
  const config = path.join(root, 'variables.env')
  writeFileSync(config, contents)
  return {root, config}
}

function run(envFile, args, env = {}) {
  // stdin is not a TTY here, so the script never prompts.
  return spawnSync('/bin/bash', [script, envFile, ...args], {
    encoding: 'utf8',
    input: '',
    env: {...process.env, ...env},
  })
}

const ldapArgs = [
  'ldap',
  '--url', 'ldap://dc.example.com:389',
  '--bind-dn', 'cn=mercury,ou=Service,dc=example,dc=com',
  '--search-dn', 'ou=People,dc=example,dc=com',
  '--search-field', 'sAMAccountName',
  '--username-field', 'displayName',
  '--admin-group', 'QA-Admins',
]

test('switches to LDAP and writes every setting single-quoted', () => {
  const {config} = makeConfig()
  const result = run(config, ldapArgs, {MERCURY_LDAP_BIND_PASSWORD: 'p$a ss#1\\x'})

  assert.equal(result.status, 10, result.stderr)
  const variables = readFileSync(config, 'utf8')
  assert.match(variables, /^AUTH_MODE='ldap'$/m)
  assert.match(variables, /^LDAP_URL='ldap:\/\/dc\.example\.com:389'$/m)
  assert.match(variables, /^LDAP_BIND_DN='cn=mercury,ou=Service,dc=example,dc=com'$/m)
  assert.ok(variables.includes("LDAP_BIND_CREDENTIALS='p$a ss#1\\x'\n"))
  assert.match(variables, /^LDAP_SEARCH_FIELD='sAMAccountName'$/m)
  assert.match(variables, /^LDAP_USERNAME_FIELD='displayName'$/m)
  assert.match(variables, /^LDAP_PRIVILEGE_MAPPING='\{"qa-admins":"admin"\}'$/m)
  assert.match(variables, /^MERCURY_DOMAIN=localhost$/m)
})

test('keeps the saved password when LDAP settings change later', () => {
  const {config} = makeConfig()
  run(config, ldapArgs, {MERCURY_LDAP_BIND_PASSWORD: 'secret'})

  const result = run(config, ['ldap', '--search-field', 'uid'])

  assert.equal(result.status, 10, result.stderr)
  const variables = readFileSync(config, 'utf8')
  assert.match(variables, /^LDAP_BIND_CREDENTIALS='secret'$/m)
  assert.match(variables, /^LDAP_SEARCH_FIELD='uid'$/m)
  assert.match(variables, /^LDAP_URL='ldap:\/\/dc\.example\.com:389'$/m)
})

test('refuses LDAP without required values when it cannot ask', () => {
  const {config} = makeConfig()
  const result = run(config, ['ldap', '--url', 'ldap://dc.example.com'])

  assert.equal(result.status, 2)
  assert.match(result.stderr, /Missing value/)
  assert.match(readFileSync(config, 'utf8'), /^AUTH_MODE=mock$/m)
})

test('rejects a server address that is not an LDAP URL', () => {
  const {config} = makeConfig()
  const result = run(config, [...ldapArgs.slice(0, 1), '--url', 'https://dc.example.com', ...ldapArgs.slice(3)],
    {MERCURY_LDAP_BIND_PASSWORD: 'secret'})

  assert.equal(result.status, 2)
  assert.match(readFileSync(config, 'utf8'), /^AUTH_MODE=mock$/m)
})

test('switches back to mock and keeps LDAP settings', () => {
  const {config} = makeConfig()
  run(config, ldapArgs, {MERCURY_LDAP_BIND_PASSWORD: 'secret'})

  const result = run(config, ['mock'])

  assert.equal(result.status, 10, result.stderr)
  const variables = readFileSync(config, 'utf8')
  assert.match(variables, /^AUTH_MODE='mock'$/m)
  assert.match(variables, /^LDAP_URL='ldap:\/\/dc\.example\.com:389'$/m)
  assert.equal(run(config, ['mock']).status, 0)
})

test('shows the method without printing the password', () => {
  const {config} = makeConfig()
  run(config, ldapArgs, {MERCURY_LDAP_BIND_PASSWORD: 'top-secret'})

  const result = run(config, [])

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Sign-in method: ldap/)
  assert.match(result.stdout, /Bind password:\s+set \(hidden\)/)
  assert.doesNotMatch(result.stdout, /top-secret/)
})

test('says that anyone can sign in only for mock', () => {
  const show = contents => run(makeConfig(contents).config, []).stdout

  assert.match(show('AUTH_MODE=mock\n'), /any name and email/)
  assert.match(show('MERCURY_DOMAIN=localhost\n'), /any name and email/)
  assert.equal(show("AUTH_MODE='saml2'\n"), 'Sign-in method: saml2\n')
})

test('writes through the release symlink to the shared config file', () => {
  const {root, config} = makeConfig()
  const link = path.join(root, 'release-variables.env')
  symlinkSync(config, link)

  const result = run(link, ['ldap', ...ldapArgs.slice(1)], {MERCURY_LDAP_BIND_PASSWORD: 'secret'})

  assert.equal(result.status, 10, result.stderr)
  assert.ok(lstatSync(link).isSymbolicLink())
  assert.match(readFileSync(config, 'utf8'), /^AUTH_MODE='ldap'$/m)
})

const fakeCertificate = '-----BEGIN CERTIFICATE-----\nMIIBfakecertificatebody\n-----END CERTIFICATE-----\n'

test('stores the company CA on one line and the admin users', () => {
  const {root, config} = makeConfig()
  const caFile = path.join(root, 'company-ca.pem')
  writeFileSync(caFile, fakeCertificate)

  const result = run(config, [...ldapArgs, '--ca-file', caFile, '--admin-user', 'jdoe, ops@example.com'],
    {MERCURY_LDAP_BIND_PASSWORD: 'secret'})

  assert.equal(result.status, 10, result.stderr)
  const variables = readFileSync(config, 'utf8')
  const stored = variables.match(/^LDAP_TLS_CA='([^']+)'$/m)
  assert.ok(stored, variables)
  assert.equal(Buffer.from(stored[1], 'base64').toString('utf8'), fakeCertificate)
  assert.match(variables, /^LDAP_ADMIN_USERS='jdoe, ops@example\.com'$/m)
  assert.match(run(config, []).stdout, /Company CA:\s+set/)
})

test('refuses a CA file that is not a PEM certificate', () => {
  const {root, config} = makeConfig()
  const caFile = path.join(root, 'company-ca.der')
  writeFileSync(caFile, 'not a certificate')

  const result = run(config, [...ldapArgs, '--ca-file', caFile], {MERCURY_LDAP_BIND_PASSWORD: 'secret'})

  assert.equal(result.status, 2)
  assert.match(readFileSync(config, 'utf8'), /^AUTH_MODE=mock$/m)
})

test('warns when no LDAP user can become an admin', () => {
  const {config} = makeConfig()
  const args = ldapArgs.slice(0, -2)

  const result = run(config, args, {MERCURY_LDAP_BIND_PASSWORD: 'secret'})

  assert.equal(result.status, 10, result.stderr)
  assert.match(result.stderr, /no LDAP user is an admin yet/)
})
