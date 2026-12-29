import assert from 'node:assert/strict'
import {EventEmitter, once} from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import {PassThrough, pipeline, Readable} from 'node:stream'
import test, {after, before, mock} from 'node:test'
import dbapi from '../lib/db/api.js'
import db from '../lib/db/index.js'
import storagePlugin from '../lib/units/base-device/support/storage.js'
import androidFiles from '../lib/units/device/plugins/filesystem.js'
import androidCapture from '../lib/units/device/plugins/screen/capture.js'
import nativeControl from '../lib/units/ios-device/plugins/native/index.js'
import wdaControl from '../lib/units/ios-device/plugins/wda/index.js'
import apkUnit from '../lib/units/storage/plugins/apk/index.js'
import imageUnit from '../lib/units/storage/plugins/image/index.js'
import storageUnit from '../lib/units/storage/temp.js'
import websocketUnit from '../lib/units/websocket/index.js'
import download from '../lib/util/download.js'
import * as jwtutil from '../lib/util/jwtutil.js'
import {WireRouter} from '../lib/wire/router.js'
import {freePort} from './fakes/ports.js'

// Runs the real units a device upload passes through, from the browser's request to
// the stored file, at the addresses the installed system uses. Only the database,
// the message bus and the devices themselves are stand-ins.

const secret = 'secret'
const token = jwtutil.encode({payload: {email: 'user@example.com', name: 'User'}, secret})
const common = async() => ({ssid: 'ssid', secret, port: await freePort()})
const picture = Buffer.from('not really a picture, but nobody looks')
const bigFile = Buffer.alloc(1024 * 1024, 'mercury ')
const read = name => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mercury-uploads-'))
const servers = []
const units = {}
const toBrowser = Object.assign(new EventEmitter(), {subscribe() {}, unsubscribe() {}})
const push = {send: ([channel, data]) => toBrowser.emit('message', channel, data)}
const devices = {}
let storageUrl
let browser

async function start(run) {
    await run()
    const server = servers.at(-1)
    if (!server.listening) {
        await once(server, 'listening')
    }
    return `http://127.0.0.1:${server.address().port}/`
}

// Sends each path to the unit scripts/nginx.conf names for it.
function startNginx() {
    const locations = [...read('scripts/nginx.conf').matchAll(/location (\/\S*) \{[^}]*?http:\/\/([\w-]+):3000/g)]
    return start(() => http.createServer((req, res) => {
        const [, , unit] = locations
            .filter(([, prefix]) => req.url.startsWith(prefix))
            .sort((a, b) => b[1].length - a[1].length)[0]
        const {method, headers} = req
        pipeline(req, http.request(new URL(req.url, units[unit]), {method, headers}, answer => {
            res.writeHead(answer.statusCode, answer.headers)
            answer.pipe(res)
        }), () => {})
    }).listen(0, '127.0.0.1'))
}

// The address docker-compose-macos.yaml gives the provider, and so every device process.
function providerStorageUrl() {
    const [, name] = read('docker-compose-macos.yaml')
        .match(/command: mercury provider .*--storage-url http:\/\/([\w-]+)(?::3000)?\/ /)
    return units[name]
}

// Speaks just enough socket.io to send a request the way the web page does.
async function openBrowser(url) {
    const socket = new WebSocket(`${url.replace('http', 'ws')}socket.io/?EIO=4&transport=websocket`)
    const done = new EventEmitter()
    const joined = new Promise(resolve => {
        socket.onmessage = ({data}) => {
            if (data.startsWith('0')) {
                socket.send(`40${JSON.stringify({token})}`)
            }
            else if (data.startsWith('40')) {
                resolve()
            }
            else if (data.startsWith('42')) {
                const [event, tx, message] = JSON.parse(data.slice(2))
                if (event === 'tx.done') {
                    done.emit(tx, {...message, body: message.body && JSON.parse(message.body)})
                }
            }
        }
    })
    await joined
    let count = 0
    const send = (event, channel, data) => {
        const tx = `tx-${++count}`
        socket.send(`42${JSON.stringify([event, channel, tx, data])}`)
        return tx
    }
    return {
        send,
        close: () => socket.close(),
        request: async(...args) => (await once(done, send(...args), {signal: AbortSignal.timeout(5000)}))[0]
    }
}

// One Android phone, one iPhone on native control and one on WebDriverAgent.
async function plugDevices(url) {
    const phone = {
        stat: async() => ({size: bigFile.length}),
        pull: async file => Readable.from([file.endsWith('.jpg') ? picture : bigFile]),
        shell: async() => Readable.from([])
    }
    const wda = {screenshot: async() => ({value: picture.toString('base64')}), resetRuntimeSettings() {}}
    const group = Object.assign(new EventEmitter(), {get: async() => {}, isAutomation: () => false, keepalive() {}})
    const plug = async(name, connect) => {
        const sub = devices[name] = new EventEmitter()
        const options = {serial: name, storageUrl: url, isSimulator: true, nativeDevice: {screenshot: async() => picture}}
        const router = new WireRouter()
        sub.on('message', router.handler())
        await connect(options, router, await storagePlugin.invoke(options), sub)
    }
    await plug('android', async(options, router, storage) => {
        const adb = {getDevice: () => phone}
        const minicap = {run: async() => Readable.from([])}
        await androidFiles.invoke(options, adb, router, push, storage)
        await androidCapture.invoke(options, adb, router, push, storage, minicap, {properties: {}})
    })
    await plug('native', (options, router, storage) => nativeControl.invoke(options, push, router, group, storage))
    await plug('wda', async(options, router, storage, sub) => {
        (await wdaControl.invoke(options, push, sub, wda, group, storage)).connect()
    })
    return {phone, wda}
}

const captures = [
    ['Android', 'screen.capture', 'android'],
    ['native iOS', 'screen.captureIos', 'native'],
    ['WebDriverAgent', 'screen.captureIos', 'wda']
]

const get = async href => {
    const res = await fetch(new URL(href, units.nginx), {headers: {Authorization: `Bearer ${token}`}})
    assert.equal(res.status, 200, href)
    return Buffer.from(await res.arrayBuffer())
}

before(async() => {
    const {createServer} = http
    mock.method(http, 'createServer', (...args) => {
        servers.push(createServer(...args))
        return servers.at(-1)
    })
    // The storage unit checks for old files forever, which would keep this process alive.
    const {setInterval} = globalThis
    mock.method(globalThis, 'setInterval', (...args) => setInterval(...args).unref())
    mock.method(db, 'connect', async() => {})
    mock.method(db, 'collection', () => ({insertMany: async() => {}}))
    mock.method(db, 'createZMQSockets', async() => ({
        sub: toBrowser, push: {send: ([channel, data]) => devices[channel].emit('message', channel, data)}
    }))
    const user = {email: 'user@example.com', group: 'user', groups: {subscribed: ['common']}}
    mock.method(dbapi, 'loadUser', async() => ({...user}))
    mock.getter(db, 'users', () => ({findOne: async() => user}))
    mock.getter(db, 'devices', () => ({
        find: () => ({toArray: async() => ['android', 'native', 'wda'].map(channel => ({channel}))})
    }))

    units['mercury-storage-temp'] = await start(async() => storageUnit({...await common(), saveDir: folder, maxFileSize: 1e9}))
    units['mercury-storage-plugin-apk'] = await start(async() => apkUnit({
        ...await common(), cacheDir: folder, storageUrl: units['mercury-storage-temp']
    }))
    units['mercury-storage-plugin-image'] = await start(async() => imageUnit({
        ...await common(), concurrency: 1, storageUrl: units['mercury-storage-temp']
    }))
    units.nginx = await startNginx()
    storageUrl = providerStorageUrl()
    browser = await openBrowser(await start(async() => websocketUnit(await common())))
})

after(() => {
    browser?.close()
    for (const server of servers) {
        server.close()
        server.closeAllConnections()
    }
    fs.rmSync(folder, {recursive: true, force: true})
})

test('a file from an Android device reaches the storage and can be downloaded', async() => {
    await plugDevices(storageUrl)
    const {success, body} = await browser.request('fs.retrieve', 'android', {file: '/sdcard/Download/big.bin'})
    assert.equal(success, true)
    assert.match(body.href, /^\/s\/blob\//)
    assert.deepEqual(await get(body.href), bigFile)
})

test('a device process can fetch an app that was uploaded for installing', async() => {
    const form = new FormData()
    form.append('file', new Blob([bigFile]), 'app.apk')
    const res = await fetch(new URL('/s/upload/apk', units.nginx), {
        method: 'POST', body: form, headers: {Authorization: `Bearer ${token}`}
    })
    const {href} = (await res.json()).resources.file
    assert.match(href, /^\/s\/apk\//)

    const storage = await storagePlugin.invoke({serial: 'android', storageUrl})
    const {path: file, cleanup} = await storage.download(href, 'android', token)
    assert.deepEqual(fs.readFileSync(file), bigFile)
    await cleanup()
})

test('reading the manifest of an app leaves no copy behind, and an upload that is gone is no error', async() => {
    const manifestOf = async href => {
        const kept = fs.readdirSync(folder)
        const res = await fetch(new URL(`${href}/manifest`, units.nginx), {headers: {Authorization: `Bearer ${token}`}})
        const body = await res.json()
        // The answer goes out before the copy is removed.
        for (let turn = 0; turn < 100 && fs.readdirSync(folder).length > kept.length; turn++) {
            await new Promise(resolve => setTimeout(resolve, 10))
        }
        assert.deepEqual(fs.readdirSync(folder), kept)
        return [res.status, body.success, body.manifest?.package]
    }
    const upload = async content => {
        const form = new FormData()
        form.append('file', new Blob([content]), 'app.apk')
        const res = await fetch(new URL('/s/upload/apk', units.nginx), {
            method: 'POST', body: form, headers: {Authorization: `Bearer ${token}`}
        })
        return (await res.json()).resources.file.href
    }
    const app = fs.readFileSync(new URL('../vendor/STFService/STFService.apk', import.meta.url))
    assert.deepEqual(await manifestOf(await upload(app)), [200, true, 'jp.co.cyberagent.stf'])
    assert.deepEqual(await manifestOf(await upload(bigFile)), [400, false, undefined])
    // Ten minutes after its last use the storage has removed it.
    assert.deepEqual(await manifestOf('/s/apk/00000000-0000-4000-8000-000000000000/app.apk'), [404, false, undefined])
})

test('a download that breaks off fails and leaves nothing behind', async t => {
    const server = await start(() => http.createServer((req, res) => {
        res.writeHead(200, {'Content-Length': bigFile.length}).write('half of the app')
        setTimeout(() => res.destroy(), 20)
    }).listen(0, '127.0.0.1'))
    const dir = fs.mkdtempSync(path.join(folder, 'broken-'))
    t.after(() => fs.rmSync(dir, {recursive: true}))
    await assert.rejects(download(server, {dir}), /before the whole file/)
    await assert.rejects(download('http://127.0.0.1:1/', {dir}), /ECONNREFUSED/)
    assert.deepEqual(fs.readdirSync(dir), [])
})

for (const [name, event, channel] of captures) {
    test(`a screenshot over ${name} reaches the storage`, async() => {
        await plugDevices(storageUrl)
        const {success, body} = await browser.request(event, channel)
        assert.equal(success, true)
        assert.match(body.href, /^\/s\/image\//)
        assert.deepEqual(await get(body.href), picture)
    })

    test(`a screenshot over ${name} that cannot be stored is answered with the reason`, async() => {
        const refused = await start(() => http.createServer((req, res) => {
            req.resume().on('end', () => res.writeHead(503).end())
        }).listen(0, '127.0.0.1'))
        await plugDevices(refused)
        const rejected = await browser.request(event, channel)
        assert.equal(rejected.success, false)
        assert.match(rejected.data, /HTTP 503/)

        await plugDevices('http://localhost:1/')
        const unreachable = await browser.request(event, channel)
        assert.equal(unreachable.success, false)
        assert.match(unreachable.data, /ECONNREFUSED/)
    })
}

test('a screenshot WebDriverAgent does not deliver is answered with an error', async() => {
    const {wda} = await plugDevices(storageUrl)
    wda.screenshot = async() => undefined // what the client gives after any failed request
    const {success, data} = await browser.request('screen.captureIos', 'wda')
    assert.equal(success, false)
    assert.match(data, /did not return a screenshot/)
})

test('a file the device stops sending is answered with an error', async() => {
    const {phone} = await plugDevices(storageUrl)
    phone.pull = async() => {
        const transfer = new PassThrough()
        transfer.write('half of the file')
        // The ADB library ends a failed transfer this way: an error, then a normal end.
        setTimeout(() => {
            transfer.emit('error', new Error('device went away'))
            transfer.end()
        }, 20)
        return transfer
    }
    const {success, data} = await browser.request('fs.retrieve', 'android', {file: '/data/locked'})
    assert.equal(success, false)
    assert.equal(data, 'device went away')
})

test('only the user who holds a device can take a file from it', async() => {
    await plugDevices(storageUrl)
    let asked = 0
    devices.inUse = new EventEmitter().on('message', () => asked++)
    browser.send('fs.retrieve', 'inUse', {file: '/sdcard/private.txt'})
    await browser.request('fs.retrieve', 'android', {file: '/sdcard/mine.txt'})
    assert.equal(asked, 0)
})

test('an upload that stands still or is cut off ends and lets go of the device', {timeout: 10000}, async t => {
    const silent = await start(() => http.createServer(req => req.resume()).listen(0, '127.0.0.1'))
    const cutOff = await start(() => http.createServer((req, res) => {
        res.writeHead(201, {'Content-Length': 100}).write('{')
        setTimeout(() => res.destroy(), 50)
    }).listen(0, '127.0.0.1'))
    const {request} = http
    t.mock.method(http, 'request', (options, ...args) => {
        assert.ok(options.timeout > 60000, 'nginx is quiet while it passes on a large file')
        return request({...options, timeout: 200}, ...args)
    })
    for (const [url, reason] of [[silent, /stood still/], [cutOff, /aborted/], ['http://localhost:1/', /ECONNREFUSED/]]) {
        const storage = await storagePlugin.invoke({serial: 'android', storageUrl: url})
        const transfer = new PassThrough()
        transfer.write('half of the file')
        await assert.rejects(storage.store('blob', transfer, {filename: 'file', jwt: token}), reason)
        assert.equal(transfer.destroyed, true)
    }
})
