import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {X509Certificate} from 'node:crypto'
import {once} from 'node:events'
import {mkdtemp, rm, writeFile} from 'node:fs/promises'
import http from 'node:http'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import test from 'node:test'
import {inflateRawSync} from 'node:zlib'
import dbapi from '../lib/db/api.js'
import db from '../lib/db/index.js'
import saml2 from '../lib/units/auth/saml2.js'
import {decode} from '../lib/util/jwtutil.js'
import logger from '../lib/util/logger.js'
import {freePort} from './fakes/ports.js'
import {makeSamlProvider} from './fakes/saml-provider.js'

const provider = makeSamlProvider()
const EMAIL_CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress'
const EMAIL_NAME_ID = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress'
const attributes = {email: 'ada@mercury.example'}

const entries = []
logger.on('entry', entry => entries.push(entry))
test.beforeEach(() => entries.splice(0))

const warnings = () => entries.filter(({priority}) => priority >= logger.Level.WARNING).map(({message}) => message)

/** The login unit as the installed system starts it, with these settings of the identity provider. Returns the unit's address. */
const startLogin = async(t, saml = {cert: provider.cert}) => {
    const createServer = http.createServer.bind(http)
    let server
    const watched = t.mock.method(http, 'createServer', (...args) => {
        server = createServer(...args)
        return server
    })
    t.mock.method(db, 'connect', async() => {})
    await saml2({
        port: await freePort(), secret: 'x', appUrl: 'https://mercury.example:443', docsUrl: 'http://docs.example/',
        saml: {entryPoint: 'http://idp.example/sso', issuer: 'mercury', ...saml}
    })
    watched.mock.restore()
    await (server.listening || once(server, 'listening'))
    t.after(() => {
        server.close()
        server.closeAllConnections()
    })
    return `http://127.0.0.1:${server.address().port}`
}

const comeBack = (unit, answer) => fetch(`${unit}/auth/saml/callback`, {method: 'POST', body: answer, redirect: 'manual'})

test('SAML sends people to the identity provider and names the address to come back to', async t => {
    const unit = await startLogin(t)
    const response = await fetch(`${unit}/auth/saml2/`, {redirect: 'manual'})
    assert.equal(response.status, 302)
    const {origin, pathname, searchParams} = new URL(response.headers.get('location'))
    assert.equal(origin + pathname, 'http://idp.example/sso')
    const request = inflateRawSync(Buffer.from(searchParams.get('SAMLRequest'), 'base64')).toString()
    // Without the port of the installed system's --app-url: the address registered there has none.
    assert.match(request, /AssertionConsumerServiceURL="https:\/\/mercury\.example\/auth\/saml\/callback"/)
    assert.match(request, /<saml:Issuer[^>]*>mercury<\/saml:Issuer>/)
    // Whoever signed in there with Windows or a second factor must not have to enter a password.
    assert.doesNotMatch(request, /RequestedAuthnContext/)
})

test('SAML lets people in wherever the identity provider puts the email and the signature', async t => {
    const unit = await startLogin(t)
    for (const [where, answer] of Object.entries({
        'the email attribute': {attributes},
        'the mail attribute': {attributes: {mail: attributes.email}},
        'the claim of Entra ID and AD FS': {attributes: {[EMAIL_CLAIM]: attributes.email}},
        'the Name ID': {nameId: attributes.email, nameIdFormat: EMAIL_NAME_ID},
        'a signed response': {attributes, signs: ['response']},
        'both signed': {attributes, signs: ['assertion', 'response']}
    })) {
        const response = await comeBack(unit, provider.answer(answer))
        assert.equal(response.status, 302, where)
        const {origin, searchParams} = new URL(response.headers.get('location'))
        assert.equal(origin, 'https://mercury.example', where)
        const {email, name} = decode(searchParams.get('jwt'), 'x')
        assert.deepEqual({email, name}, {email: 'ada@mercury.example', name: 'ada'}, where)
    }
})

test('SAML lets nobody in with an answer that is not signed or not meant for Mercury', async t => {
    const unit = await startLogin(t)
    for (const [answer, reason] of [
        [provider.answer({attributes, signs: []}), /Invalid signature/],
        [makeSamlProvider().answer({attributes}), /Invalid signature/],
        [provider.answer({attributes, audience: 'another application'}), /audience mismatch\. Expected: mercury Received: another application/],
        [provider.answer({attributes, lasts: -60}), /expired: clocks skewed too much/]
    ]) {
        entries.splice(0)
        const response = await comeBack(unit, answer)
        assert.equal(response.status, 500)
        assert.equal(response.headers.get('location'), null)
        assert.match(warnings().join('\n'), reason)
    }
})

test('somebody whose address SAML does not send reads why they are not let in', async t => {
    const unit = await startLogin(t)
    const response = await comeBack(unit, provider.answer({attributes: {department: 'Quality'}, nameId: 'Ada Guest'}))
    assert.equal(response.status, 403)
    assert.match(await response.text(), /did not send your email address.*ask your administrator/is)
    assert.deepEqual(warnings(), [
        'Missing email in profile: got attributes [department] and a NameID in format urn:oasis:names:tc:SAML:2.0:nameid-format:persistent'
    ])
    // The log names what arrived, not whose it is.
    assert.doesNotMatch(entries.map(({message, details}) => message + details).join('\n'), /Quality|Ada Guest/)
})

test('the contact and the documentation are there before anybody signs in', async t => {
    const owner = {email: 'admin@mercury.example', name: 'Admin'}
    t.mock.method(dbapi, 'getRootGroup', async() => ({owner}))
    const unit = await startLogin(t)
    assert.deepEqual(await (await fetch(`${unit}/auth/contact`)).json(), {success: true, contact: owner})
    assert.deepEqual(await (await fetch(`${unit}/auth/docs`)).json(), {success: true, docsUrl: 'http://docs.example/'})

    t.mock.method(dbapi, 'getRootGroup', async() => {
        throw new Error('connect ECONNREFUSED 10.0.0.5:27017')
    })
    assert.equal((await fetch(`${unit}/auth/contact`)).status, 500)
    assert.deepEqual(warnings(), ['Unexpected error: Error: connect ECONNREFUSED 10.0.0.5:27017'])
})

test('SAML takes the certificate in every form that people have it in', async t => {
    const folder = await mkdtemp(join(tmpdir(), 'saml-login-'))
    t.after(() => rm(folder, {recursive: true, force: true}))
    const certPath = join(folder, 'idp.pem')
    await writeFile(certPath, provider.cert)
    for (const [form, saml] of Object.entries({
        PEM: {cert: provider.cert},
        'a PEM file as base64': {cert: Buffer.from(provider.cert).toString('base64')},
        'the base64 of the metadata': {cert: new X509Certificate(provider.cert).raw.toString('base64')},
        'the path of a file': {certPath}
    })) {
        const unit = await startLogin(t, saml)
        assert.equal((await comeBack(unit, provider.answer({attributes}))).status, 302, form)
        assert.equal((await comeBack(unit, makeSamlProvider().answer({attributes}))).status, 500, form)
    }
})

test('SAML does not start without a certificate that it can read', () => {
    const start = (env = {}) => spawnSync(process.execPath, [
        'lib/cli/index.js', 'auth-saml2', '--port', '0', '--secret', 'x', '--app-url', 'https://mercury.example',
        '--saml-id-provider-entry-point-url', 'http://idp.example/sso', '--saml-id-provider-issuer', 'mercury'
    ], {cwd: resolve(import.meta.dirname, '..'), encoding: 'utf8', timeout: 30000, env: {...process.env, ...env}})
    const missing = start()
    assert.equal(missing.status, 1)
    assert.match(missing.stdout + missing.stderr, /Missing --saml-id-provider-cert/)
    const broken = start({SAML_ID_PROVIDER_CERT: Buffer.from('no certificate').toString('base64')})
    assert.equal(broken.status, 1)
    assert.match(broken.stdout + broken.stderr, /Cannot read the identity provider certificate/)
})
