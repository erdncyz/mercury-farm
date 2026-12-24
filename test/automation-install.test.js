import assert from 'node:assert/strict'
import {EventEmitter, once} from 'node:events'
import {readFile} from 'node:fs/promises'
import http from 'node:http'
import test from 'node:test'
import dbapi from '../lib/db/api.js'
import {appAddress, installOnDevice} from '../lib/units/api/controllers/autotests.js'
import storagePlugin from '../lib/units/base-device/support/storage.js'
import {Any} from '../lib/wire/google/protobuf/any.js'
import wireutil from '../lib/wire/util.js'
import {Envelope, InstallMessage} from '../lib/wire/wire.js'

const SERIAL = 'phone-1'
const user = {email: 'user@example.com', privilege: 'user', groups: {subscribed: ['common']}}
const used = {owner: {email: user.email}, group: {owner: {email: 'admin@example.com'}}}

/** Asks the API to install an app; `answer` is what the device says about it. */
async function install(t, {device = used, url = 'https://ci.example.com/app.apk', installFlags, answer} = {}) {
    const channelRouter = new EventEmitter()
    const sent = []
    const response = Promise.withResolvers()
    t.mock.method(dbapi, 'loadDevice', async(groups, serial) => {
        assert.deepEqual(groups, user.groups.subscribed)
        return serial === SERIAL && device ? {serial, channel: 'device_channel', present: true, ready: true, ...device} : null
    })
    await installOnDevice({
        params: {serial: SERIAL},
        body: {url, installFlags},
        hostname: 'farm.example.com',
        user,
        internalJwt: 'token of the user',
        options: {
            authUrl: 'https://mercury.example.com/auth/mock/',
            channelRouter,
            sub: {subscribe() {}, unsubscribe() {}},
            push: {
                send([, data]) {
                    const {message, channel} = Envelope.fromBinary(data)
                    assert.equal(message.typeUrl, Any.typeNameToUrl(InstallMessage.typeName))
                    sent.push(Any.unpack(message, InstallMessage))
                    channelRouter.emit(channel, channel, answer(wireutil.reply(SERIAL)))
                }
            }
        }
    }, {
        headersSent: false,
        setHeader() {},
        status(code) {
            this.code = code
            return this
        },
        json(body) {
            response.resolve({code: this.code, ...body})
        }
    })
    return {...await response.promise, sent}
}

test('an upload is named by its path, every other address stays as it is', () => {
    const own = ['farm.example.com', 'mercury.example.com']
    for (const [address, expected] of [
        ['/s/apk/1/app.apk', '/s/blob/1/app.apk'],
        ['http://farm.example.com/s/apk/1/apk', '/s/blob/1/apk'],
        ['https://mercury.example.com:8443/s/blob/1/a', '/s/blob/1/a'],
        ['https://ci.example.com/apk/app.apk', 'https://ci.example.com/apk/app.apk'],
        ['https://ci.example.com/s/apk/1/app.apk?x=1', 'https://ci.example.com/s/apk/1/app.apk?x=1'],
        ['file:///etc/hosts', null],
        ['http://', null]
    ]) {
        assert.equal(appAddress(address, own), expected, address)
    }
    assert.equal(appAddress('/s/apk/1/a', ['localhost', undefined]), '/s/blob/1/a')
})

test('the API answers as soon as the device has installed the app', async t => {
    const {code, success, description, sent} = await install(t, {
        url: 'http://farm.example.com/s/apk/1/app', installFlags: ['-r', '-g'], answer: reply => reply.okay('INSTALL_SUCCEEDED', {pkg: 'a'})
    })
    assert.deepEqual([code, success, description], [200, true, 'Installed successfully'])
    assert.equal(sent.length, 1)
    assert.deepEqual([sent[0].href, sent[0].installFlags, sent[0].jwt], ['/s/blob/1/app', ['-r', '-g'], 'token of the user'])
})

test('the API passes on why the app was not installed', async t => {
    const {code, success, description, sent} = await install(t, {answer: reply => reply.fail('INSTALL_FAILED_OLDER_SDK')})
    assert.deepEqual([code, success, description], [400, false, 'INSTALL_FAILED_OLDER_SDK'])
    assert.deepEqual([sent[0].href, sent[0].installFlags], ['https://ci.example.com/app.apk', []])
})

test('an app is installed only on a device that is there for the caller', async t => {
    const other = {email: 'other@example.com'}
    const answer = reply => reply.okay('Installed successfully')
    for (const [device, code] of [
        [used, 200],
        // Reserved for a run, but not opened yet
        [{owner: null, group: {owner: {email: user.email}}}, 200],
        [{owner: null, group: {owner: other}}, 403],
        [{owner: other, group: {owner: {email: user.email}}}, 403],
        [{...used, present: false}, 403],
        [{...used, ready: false}, 403],
        [null, 404]
    ]) {
        const result = await install(t, {device, answer})
        assert.deepEqual([result.code, result.sent.length], [code, code === 200 ? 1 : 0], JSON.stringify(device))
    }
    const strange = await install(t, {url: 'file:///etc/hosts', answer})
    assert.deepEqual([strange.code, strange.sent.length], [400, 0])
})

test('only the own storage sees the token when a device downloads an app', async t => {
    const serve = async answer => {
        const server = http.createServer(answer).listen(0, '127.0.0.1')
        await once(server, 'listening')
        t.after(() => server.close())
        return `http://127.0.0.1:${server.address().port}`
    }
    const seen = []
    const answer = name => ({url, headers}, res) => {
        seen.push([name, url, headers.authorization, headers.device, headers.channel])
        res.statusCode = url.includes('missing') ? 404 : 200
        res.end(res.statusCode === 404 ? 'x'.repeat(5000) : 'an app')
    }
    const [storageUrl, outside] = [await serve(answer('own')), await serve(answer('outside'))]
    const storage = await storagePlugin.invoke({storageUrl: `${storageUrl}/`, serial: SERIAL})
    for (const href of ['/s/blob/1/app', `${outside}/apk/app.apk?key=1`]) {
        const {path, cleanup} = await storage.download(href, 'channel', 'token')
        assert.equal(await readFile(path, 'utf8'), 'an app')
        await cleanup()
    }
    assert.deepEqual(seen, [
        ['own', '/s/blob/1/app', 'Bearer token', SERIAL, 'channel'],
        ['outside', '/apk/app.apk?key=1', undefined, undefined, undefined]
    ])

    await assert.rejects(storage.download(`${outside}/missing`, 'channel', 'token'), ({message}) =>
        message.startsWith('Could not download file. Server returned status = 404, xxx') && message.length < 300)
    // Nothing listens on this port.
    await assert.rejects(storage.download('http://127.0.0.1:9/app', 'channel', 'token'), /^Error: Could not download file\. (?!fetch failed)./)
})
