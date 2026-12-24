import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp, rm, writeFile} from 'node:fs/promises'
import http from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test, {describe} from 'node:test'
import {setTimeout as sleep} from 'node:timers/promises'
import {crc32} from 'node:zlib'
import {WebSocket} from 'ws'
import * as zmq from 'zeromq'
import {failureReason, parseApps, parseCapabilities} from '../lib/units/tizen-device/plugins/sdb/index.js'
import {installError} from '../lib/units/tizen-device/plugins/install.js'
import {readPackageId} from '../lib/units/tizen-device/plugins/util/package-id.js'
import {shownValue} from '../lib/units/tizen-device/plugins/webinspector/index.js'
import {Any} from '../lib/wire/google/protobuf/any.js'
import wireutil from '../lib/wire/util.js'
import * as wire from '../lib/wire/wire.js'
import {freePort} from './fakes/ports.js'
import {startFakeSamsungTv} from './fakes/samsung-tv.js'

/** A zip with uncompressed entries, enough for a TV package. */
const zip = files => {
    const locals = []
    const directory = []
    let offset = 0
    for (const [name, content] of Object.entries(files)) {
        const data = Buffer.from(content)
        const fields = Buffer.alloc(26)
        fields.writeUInt16LE(20, 0)
        fields.writeUInt32LE(crc32(data), 10)
        fields.writeUInt32LE(data.length, 14)
        fields.writeUInt32LE(data.length, 18)
        fields.writeUInt16LE(name.length, 22)
        const position = Buffer.alloc(14)
        position.writeUInt32LE(offset, 10)
        const local = Buffer.concat([Buffer.from('PK\x03\x04'), fields, Buffer.from(name), data])
        locals.push(local)
        directory.push(Buffer.from('PK\x01\x02\x14\x00'), fields, position, Buffer.from(name))
        offset += local.length
    }
    const entries = Buffer.concat(directory)
    const end = Buffer.alloc(18)
    end.writeUInt16LE(Object.keys(files).length, 4)
    end.writeUInt16LE(Object.keys(files).length, 6)
    end.writeUInt32LE(entries.length, 8)
    end.writeUInt32LE(offset, 12)
    return Buffer.concat([...locals, entries, Buffer.from('PK\x05\x06'), end])
}

const webApp = (id = 'abcdefghij.Fresh') => ({
    'icon.png': 'no picture',
    'config.xml': `<?xml version="1.0"?><widget xmlns:tizen="http://tizen.org/ns/widgets">
        <tizen:application id="${id}" package="${id.split('.')[0]}" required_version="4.0"/></widget>`
})

test('reads the app lists of every kind of TV', () => {
    const blocks = [
        '------------------------------------------------------------',
        '--------app_id        = abcdefghij--------',
        '--------app_title      = My -- App--------',
        '--------app_tizen_id   = abcdefghij.Demo--------',
        '--------is_removable   = 1--------',
        '------------------------------------------------------------',
        '',
        '--------app_id        = klmnopqrst--------',
        '--------app_title      = Player--------',
        '--------app_tizen_id   = klmnopqrst.Player--------'
    ].join('\r\n')
    assert.deepEqual([...parseApps(blocks)], [['My -- App', 'abcdefghij.Demo'], ['Player', 'klmnopqrst.Player']])

    const table = '\t\t Name \t\t AppID \r\n=====\r\n\t \'It\'s on\'\t \'org.tizen.on\'\r\n\t \'\'\t \'org.tizen.hidden\'\r\n====='
    assert.deepEqual([...parseApps(table)], [['It\'s on', 'org.tizen.on'], ['org.tizen.hidden', 'org.tizen.hidden']])

    // Two apps may have the same name; both must stay in the list.
    const twins = '\'Demo\' \'a.Demo\'\n\'Demo\' \'b.Demo\''
    assert.deepEqual([...parseApps(twins)], [['Demo', 'a.Demo'], ['Demo (b.Demo)', 'b.Demo']])

    assert.equal(parseApps('--------apps count: 0--------').size, 0)
    assert.equal(parseApps('closed'), null)
    assert.equal(parseApps('/bin/sh: line 1: 0: command not found'), null)
})

test('reads what the TV says about itself and why it refused something', () => {
    assert.deepEqual(parseCapabilities('profile_name:tv\r\nplatform_version:6.5\r\nsdk_toolpath:/home/owner/share/tmp/sdk_tools'), {
        profile_name: 'tv',
        platform_version: '6.5',
        sdk_toolpath: '/home/owner/share/tmp/sdk_tools'
    })

    const refused = 'app_id[abc.Demo] install start\napp_id[abc.Demo] install failed[118, -12], reason: Check certificate error : ' +
        ':Invalid certificate chain with certificate in signature.:<-3>\nspend time for wascmd is [412]ms'
    assert.match(failureReason(refused), /^install failed\[118, -12\], reason/)
    assert.equal(installError(failureReason(refused)), 'INSTALL_ERROR_APP_SIGNING')
    assert.equal(installError('install failed[-11], reason: no space'), 'install failed[-11], reason: no space')
})

test('finds the id of the app in a TV package', async() => {
    const folder = await mkdtemp(join(tmpdir(), 'tizen-package-'))
    const read = async(name, content) => {
        const path = join(folder, name)
        await writeFile(path, content)
        return readPackageId(path)
    }
    try {
        assert.equal(await read('web.wgt', zip(webApp('abcdefghij.Fresh'))), 'abcdefghij.Fresh')
        assert.equal(await read('native.tpk', zip({
            'tizen-manifest.xml': '<manifest package="org.demo"><ui-application appid="org.demo.tv" exec="demo.dll"></ui-application></manifest>'
        })), 'org.demo.tv')

        for (const wrong of [zip({'index.html': '<html/>'}), zip({'config.xml': '<widget/>'}), 'not a zip at all']) {
            await assert.rejects(read('wrong.wgt', wrong), /INSTALL_ERROR_INVALID_PACKAGE/)
        }
    }
    finally {
        await rm(folder, {recursive: true, force: true})
    }
})

test('shows console values the way the app printed them', () => {
    assert.equal(shownValue({type: 'string', value: 'hello'}), 'hello')
    assert.equal(shownValue({type: 'object', subtype: 'null', value: null}), null)
    assert.equal(shownValue({type: 'undefined'}), undefined)
    assert.ok(Object.is(shownValue({type: 'number', unserializableValue: '-0'}), -0))
    assert.equal(shownValue({type: 'bigint', unserializableValue: '12n'}), 12n)
    assert.equal(shownValue({type: 'function', description: 'function go() {}'}), 'function go() {}')
    assert.deepEqual(shownValue({type: 'object', description: 'Object', preview: {overflow: false, properties: [
        {name: 'volume', type: 'number', value: '12'},
        {name: 'muted', type: 'boolean', value: 'false'},
        {name: 'source', type: 'object', subtype: 'null', value: 'null'}
    ]}}), {volume: 12, muted: false, source: null})
    assert.deepEqual(shownValue({type: 'object', subtype: 'array', description: 'Array(2)', preview: {
        overflow: false,
        properties: [{name: '0', type: 'number', value: '1'}, {name: '1', type: 'string', value: 'two'}]
    }}), [1, 'two'])
    assert.equal(shownValue({type: 'object', description: 'Array(200)', subtype: 'array', preview: {overflow: true, properties: []}}), 'Array(200)')
})

/** The rest of Mercury as a TV's worker sees it: its message bus and the storage with an uploaded file. */
const startBench = async(tv, {upload = Buffer.alloc(0), args = []} = {}) => {
    const pull = new zmq.Pull()
    const pub = new zmq.Publisher()
    await pull.bind('tcp://127.0.0.1:*')
    await pub.bind('tcp://127.0.0.1:*')

    const storage = http.createServer((request, response) => response.end(upload)).listen(0, '127.0.0.1')
    await once(storage, 'listening')

    const [publicPort, connectPort, inspectPort] = [await freePort(), await freePort(), await freePort()].map(String)
    const worker = spawn(process.execPath, [
        'bin/mercury.mjs', 'tizen-device',
        '--provider', 'bench',
        '--public-ip', '127.0.0.1', '--public-port', publicPort,
        '--device-host', '127.0.0.1', '--device-port', String(tv.port),
        '--connect-port', connectPort, '--app-inspect-port', inspectPort,
        '--connect-push', pull.lastEndpoint, '--connect-sub', pub.lastEndpoint,
        '--storage-url', `http://127.0.0.1:${storage.address().port}/`,
        ...args
    ], {env: {...process.env, TIZEN_HOME: tv.home}})
    let log = ''
    worker.stdout.on('data', chunk => (log += chunk))
    worker.stderr.on('data', chunk => (log += chunk))
    const ended = once(worker, 'exit')

    const received = []
    const waiting = new Set()
    const types = Object.values(wire).filter(type => type?.typeName)
    const reader = (async() => {
        for await (const [channel, data] of pull) {
            const {message} = wire.Envelope.fromBinary(data)
            const type = types.find(({typeName}) => Any.typeNameToUrl(typeName) === message.typeUrl)
            received.push({channel: channel.toString(), type, body: Any.unpack(message, type)})
            waiting.forEach(check => check())
        }
    })().catch(() => {})

    const next = (type, matches = () => true, timeout = 20_000) => new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            waiting.delete(check)
            reject(new Error(`No ${type.typeName} within ${timeout} ms. The worker said:\n${log}`))
        }, timeout)
        const check = () => {
            const index = received.findIndex(item => item.type === type && matches(item))
            if (index >= 0) {
                clearTimeout(timer)
                waiting.delete(check)
                resolve(received.splice(index, 1)[0].body)
            }
        }
        waiting.add(check)
        check()
    })

    const bench = {
        ended,
        next,
        log: () => log,
        send: (type, body = {}, channel) => pub.send([bench.channel, wireutil.pack(type, type.create(body), channel)]),

        /** Sends a request the way the page does and waits for the final answer. */
        ask: async(type, body) => {
            const channel = `tx.${Math.random()}`
            await bench.send(type, body, channel)
            const {success, data, body: content} = await next(wire.TransactionDoneMessage, item => item.channel === channel)
            return {success, data, content: content && JSON.parse(content)}
        },
        progress: () => received.filter(item => item.type === wire.TransactionProgressMessage).map(({body}) => body.progress),
        introduce: async() => {
            const introduction = await next(wire.DeviceIntroductionMessage)
            bench.channel = introduction.provider.channel
            await pub.send([wireutil.global, wireutil.pack(wire.DeviceRegisteredMessage, {serial: introduction.serial})])
            return introduction
        },
        interrupt: () => worker.kill('SIGINT'),
        stop: async() => {
            worker.kill('SIGKILL')
            await ended
            pull.close()
            pub.close()
            await reader
            storage.close()
        }
    }
    return bench
}

const withTv = (options, benchOptions, run) => async() => {
    const tv = await startFakeSamsungTv(options)
    const bench = await startBench(tv, benchOptions)
    try {
        await run(tv, bench)
    }
    finally {
        await bench.stop()
        await tv.stop()
    }
}

/** Everything the inspector server sends, console lines in console-feed's packed form. */
const openInspector = async url => {
    const socket = new WebSocket(url)
    const messages = []
    socket.on('message', data => messages.push(data.toString()))
    await once(socket, 'open')
    return {
        socket,
        until: async(pattern) => {
            for (let tries = 0; tries < 100; tries++) {
                const found = messages.find(message => pattern.test(message))
                if (found) {
                    return found
                }
                await sleep(50)
            }
            throw new Error(`Nothing matches ${pattern} in ${messages.join('\n')}`)
        }
    }
}

const owner = {email: 'tester@example.com', name: 'Tester', group: 'group-of-tester'}

// Each has its own TV, worker and ports, so they need not wait for each other.
describe('the worker of a Samsung TV', {concurrency: true}, () => {
    test('a TV as sold is listed, opened, inspected and left', withTv({}, {}, async(tv, bench) => {
        const introduction = await bench.introduce()
        assert.equal(introduction.serial, `127.0.0.1:${tv.port}`)
        assert.equal(introduction.status, wire.DeviceStatus.ONLINE)

        // The worker takes messages once it is subscribed to its channel, just before the introduction.
        await bench.send(wire.ProbeMessage)
        const identity = await bench.next(wire.DeviceIdentityMessage)
        assert.equal(identity.platform, 'Tizen')
        assert.equal(identity.manufacturer, 'Samsung')
        assert.equal(identity.model, 'QE55Q80AATXTR')
        assert.equal(identity.marketName, 'Samsung QE55Q80AATXTR')
        assert.equal(identity.version, '6.5')
        assert.deepEqual([identity.display.width, identity.display.height], [1920, 1080])
        assert.equal((await bench.next(wire.CapabilitiesMessage)).tv, true)

        await bench.send(wire.GroupMessage, {owner, timeout: 60_000})
        await bench.next(wire.JoinGroupMessage)

        assert.deepEqual(await bench.ask(wire.GetInstalledApplications), {
            success: true,
            data: 'success',
            content: {Demo: 'abcdefghij.Demo', Player: 'klmnopqrst.Player'}
        })

        const early = await bench.ask(wire.GetAppInspectServerUrl)
        assert.deepEqual([early.success, early.data], [false, 'No application is open for inspection'])

        const opened = await bench.ask(wire.LaunchDeviceApp, {pkg: 'abcdefghij.Demo'})
        assert.equal(opened.success, true, opened.data)
        assert.equal(tv.running.id, 'abcdefghij.Demo')

        assert.match((await bench.ask(wire.GetAppHTML)).content.content, /<h1>Demo<\/h1>/)
        assert.equal((await bench.ask(wire.GetAppAssetsList)).content.assets[0].url, 'app:///main.js')
        assert.deepEqual((await bench.ask(wire.GetAppAsset, {url: 'app:///main.js'})).content, {
            content: '// frame app:///main.js',
            base64Encoded: false
        })

        // Only the user who opened the app can follow it.
        const {content: url} = await bench.ask(wire.GetAppInspectServerUrl)
        await assert.rejects(openInspector(url.replace(/token=.*/, '')), /401/)
        await assert.rejects(openInspector(url.replace(/token=.*/, 'token=guess')), /401/)
        const inspector = await openInspector(url)
        await inspector.until(/htmlUpdate.*<h1>Demo<\/h1>/)
        await inspector.until(/Demo started/)
        tv.running.page.print('sound', {volume: 12, source: {name: 'HDMI'}})
        tv.running.page.print('right after')
        assert.match(await inspector.until(/"sound"/), /"volume":12,"source":"Object"/)
        await inspector.until(/right after/)
        inspector.socket.send('12345')
        await inspector.until(/"result"/)
        inspector.socket.send('broken(')
        await inspector.until(/SyntaxError/)

        // Another app replaces it; the page keeps its connection.
        assert.equal((await bench.ask(wire.LaunchDeviceApp, {pkg: 'klmnopqrst.Player'})).success, true)
        assert.equal(tv.running.id, 'klmnopqrst.Player')
        await inspector.until(/Player started/)

        const unknown = await bench.ask(wire.LaunchDeviceApp, {pkg: 'klmnopqrst.Gone'})
        assert.deepEqual([unknown.success, unknown.data], [false, 'The TV did not open klmnopqrst.Gone for inspection'])
        assert.equal((await bench.ask(wire.LaunchDeviceApp, {pkg: 'bad id; reboot'})).data, 'Not an app id: bad id; reboot')

        // Someone closes the app with the TV's own remote.
        assert.equal((await bench.ask(wire.LaunchDeviceApp, {pkg: 'abcdefghij.Demo'})).success, true)
        tv.running.page.close()
        await inspector.until(/The app was closed on the TV/)
        assert.equal((await bench.ask(wire.GetAppHTML)).data, 'No application is open for inspection')
        assert.deepEqual((await bench.ask(wire.KillDeviceApp)).content, {result: true})
        assert.deepEqual((await bench.ask(wire.KillDeviceApp)).content, {result: true})

        assert.equal((await bench.ask(wire.LaunchDeviceApp, {pkg: 'abcdefghij.Demo'})).success, true)
        const closed = once(inspector.socket, 'close')
        await bench.send(wire.UngroupMessage)
        await bench.next(wire.LeaveGroupMessage)
        await closed
        await sleep(1500)
        assert.equal(tv.running, null)
        await assert.rejects(openInspector(url), /ECONNREFUSED/)
    }))

    test('an app is installed, opened and removed', withTv({}, {upload: zip(webApp())}, async(tv, bench) => {
        await bench.introduce()

        const installed = await bench.ask(wire.InstallMessage, {href: '/s/blob/1/fresh.wgt', launch: true, manifest: ''})
        assert.deepEqual(installed, {success: true, data: 'INSTALL_SUCCEEDED', content: {pkg: 'abcdefghij.Fresh'}})
        assert.equal(tv.running.id, 'abcdefghij.Fresh')
        const progress = bench.progress()
        assert.deepEqual(progress, [...progress].sort((a, b) => a - b))
        assert.equal(progress.at(-1), 95)

        assert.equal((await bench.ask(wire.UninstallMessage, {packageName: 'abcdefghij.Fresh'})).success, true)
        assert.equal(tv.installed.has('abcdefghij.Fresh'), false)

        const refused = await bench.ask(wire.UninstallMessage, {packageName: 'abcdefghij.Fresh'})
        assert.deepEqual([refused.success, refused.data], [false, 'uninstall failed[116]'])
    }))

    test('a package the TV refuses is reported with the reason', withTv({}, {
        upload: zip({...webApp(), 'author-signature.xml': 'unsigned'})
    }, async(tv, bench) => {
        await bench.introduce()
        const refused = await bench.ask(wire.InstallMessage, {href: '/s/blob/1/fresh.wgt', launch: true, manifest: ''})
        assert.deepEqual([refused.success, refused.data], [false, 'INSTALL_ERROR_APP_SIGNING'])
    }))

    test('a TV that opens debug ports only through sdb is inspected through it', withTv({debugPortOpen: false, version: '3.0'}, {}, async(tv, bench) => {
        await bench.introduce()
        const opened = await bench.ask(wire.LaunchDeviceApp, {pkg: 'abcdefghij.Demo'})
        assert.equal(opened.success, true, opened.data)
        assert.match((await bench.ask(wire.GetAppHTML)).content.content, /<h1>Demo<\/h1>/)
        assert.ok(tv.calls.some(call => call.endsWith('shell 0 debug abcdefghij.Demo 300')))
    }))

    test('the emulator works with the commands of its shell', withTv({retail: false}, {upload: zip(webApp())}, async(tv, bench) => {
        await bench.introduce()
        await bench.send(wire.ProbeMessage)
        const {display} = await bench.next(wire.DeviceIdentityMessage)
        assert.deepEqual([display.width, display.height], [1280, 2160])

        assert.equal((await bench.ask(wire.GetInstalledApplications)).content.Demo, 'abcdefghij.Demo')
        const opened = await bench.ask(wire.LaunchDeviceApp, {pkg: 'abcdefghij.Demo'})
        assert.equal(opened.success, true, opened.data)
        assert.deepEqual((await bench.ask(wire.KillDeviceApp)).content, {result: true})

        const installed = await bench.ask(wire.InstallMessage, {href: '/s/blob/1/fresh.wgt', launch: false, manifest: ''})
        assert.deepEqual(installed, {success: true, data: 'INSTALL_SUCCEEDED', content: {pkg: 'abcdefghij.Fresh'}})
    }))

    test('the worker ends when the TV is switched off, so that it leaves the device list', withTv({}, {
        args: ['--heartbeat-interval', '300', '--ping-frequency', '1']
    }, async(tv, bench) => {
        await bench.introduce()
        await bench.next(wire.DeviceHeartbeatMessage)
        tv.turnOff()
        assert.equal((await bench.next(wire.DeviceAbsentMessage)).serial, `127.0.0.1:${tv.port}`)
        const [code] = await Promise.race([bench.ended, sleep(15_000, ['still running'], {ref: false})])
        assert.equal(code, 1, bench.log())
        assert.match(bench.log(), /The TV is off or left the network/)
    }))

    test('the worker ends when it is interrupted while the TV is on', withTv({}, {}, async(tv, bench) => {
        await bench.introduce()
        bench.interrupt()
        assert.equal((await bench.next(wire.DeviceAbsentMessage)).serial, `127.0.0.1:${tv.port}`)
        const [code] = await Promise.race([bench.ended, sleep(5_000, ['still running'], {ref: false})])
        assert.equal(code, 0, bench.log())
    }))
})
