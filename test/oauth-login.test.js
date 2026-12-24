import assert from 'node:assert/strict'
import {once} from 'node:events'
import http from 'node:http'
import test from 'node:test'
import dbapi from '../lib/db/api.js'
import db from '../lib/db/index.js'
import oauth2 from '../lib/units/auth/oauth2/index.js'
import {decode} from '../lib/util/jwtutil.js'
import logger from '../lib/util/logger.js'
import {freePort} from './fakes/ports.js'

const entries = []
logger.on('entry', entry => entries.push(entry))
test.beforeEach(() => entries.splice(0))

const warnings = () => entries.filter(({priority}) => priority >= logger.Level.WARNING).map(({message}) => message)

/** The login unit with an identity provider that signs everybody in with this profile. Returns the unit's address. */
const startLogin = async(t, profile, domain) => {
    const servers = []
    const createServer = http.createServer.bind(http)
    t.mock.method(http, 'createServer', (...args) => {
        servers.push(createServer(...args))
        return servers.at(-1)
    })
    t.after(() => servers.forEach(server => {
        server.close()
        server.closeAllConnections()
    }))
    const addressOf = async server => {
        await (server.listening || once(server, 'listening'))
        return `http://127.0.0.1:${server.address().port}`
    }
    const provider = await addressOf(http.createServer((request, response) => {
        response.setHeader('Content-Type', 'application/json')
        response.end(JSON.stringify(request.url === '/token' ? {access_token: 'access', token_type: 'bearer'} : profile))
    }).listen(0, '127.0.0.1'))

    t.mock.method(db, 'connect', async() => {})
    await oauth2({
        port: await freePort(), secret: 'x', appUrl: 'http://mercury.example/', domain, oauth: {
            authorizationURL: `${provider}/authorize`, tokenURL: `${provider}/token`, userinfoURL: `${provider}/userinfo`,
            clientID: 'id', clientSecret: 'secret', callbackURL: 'http://mercury.example/auth/oauth/callback', scope: ['email']
        }
    })
    return addressOf(servers.at(-1))
}

const signIn = unit => fetch(`${unit}/auth/oauth/callback?code=1`, {redirect: 'manual'})

test('OAuth lets in an address of the allowed domain', async t => {
    const unit = await startLogin(t, {email: 'ada@mercury.example'}, '@mercury.example')
    const response = await signIn(unit)
    assert.equal(response.status, 302)
    const {jwt} = Object.fromEntries(new URL(response.headers.get('location')).searchParams)
    assert.equal(decode(jwt, 'x').email, 'ada@mercury.example')
})

test('OAuth lets in nobody whose address only ends like the allowed domain', async t => {
    const profile = {}
    for (const [domain, allowed, refused] of [
        [
            'mercury.example',
            ['ada@mercury.example', 'Ada@Mercury.EXAMPLE', 'ada@lab.mercury.example'],
            ['eve@notmercury.example', 'eve@mercury.example.org', 'mercury.example@guest.example']
        ],
        // With an @ it is this domain alone, with a dot only its subdomains.
        ['@Mercury.example', ['ada@mercury.example'], ['ada@lab.mercury.example', 'eve@notmercury.example']],
        ['.mercury.example', ['ada@lab.mercury.example'], ['ada@mercury.example', 'eve@lab.notmercury.example']],
        [undefined, ['ada@mercury.example', 'eve@guest.example'], []]
    ]) {
        const unit = await startLogin(t, profile, domain)
        for (const email of [...allowed, ...refused]) {
            profile.email = email
            const {status} = await signIn(unit)
            assert.equal(status, allowed.includes(email) ? 302 : 403, `${email} with the domain ${domain}`)
        }
    }
})

test('somebody with an address of another domain reads why OAuth does not let them in', async t => {
    const unit = await startLogin(t, {name: 'Ada Guest', email: '<b>ada@guest.example'}, '@mercury.example')
    const response = await signIn(unit)
    assert.equal(response.status, 403)
    // The address comes from outside, so the browser must not take it for HTML.
    assert.match(response.headers.get('content-type'), /^text\/plain/)
    assert.match(await response.text(), /^You signed in as <b>ada@guest\.example, .*ask your administrator/is)
    assert.deepEqual(warnings(), ['Refused an email outside the domain "@mercury.example"'])
})

test('somebody whose address OAuth does not send reads why they are not let in', async t => {
    const unit = await startLogin(t, {sub: '42', name: 'Ada Guest', email: null})
    const response = await signIn(unit)
    assert.equal(response.status, 403)
    assert.match(await response.text(), /did not send your email address.*ask your administrator/is)
    assert.deepEqual(warnings(), ['Missing email in profile: got the fields [sub, name, email]'])
})

test('the login log names the reason of a failure and nobody who tried to log in', async t => {
    t.mock.method(dbapi, 'getRootGroup', async() => {
        throw new Error('connect ECONNREFUSED 10.0.0.5:27017')
    })
    const unit = await startLogin(t, {sub: '42', name: 'Ada Guest', email: 'ada@guest.example'}, '@mercury.example')
    assert.equal((await fetch(`${unit}/auth/contact`)).status, 500)
    assert.deepEqual(warnings(), ['Unexpected error: Error: connect ECONNREFUSED 10.0.0.5:27017'])

    await signIn(unit)
    assert.doesNotMatch(entries.map(({message, details}) => message + details).join('\n'), /Ada|guest\.example/)
})
