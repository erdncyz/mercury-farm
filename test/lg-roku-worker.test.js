import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {setTimeout as sleep} from 'node:timers/promises'
import {WebSocket} from 'ws'
import {WebosTv} from '../lib/units/tv-device/drivers/webos.js'
import {idsByName} from '../lib/units/tv-device/plugins/apps.js'
import {priorityOf} from '../lib/units/tv-device/plugins/logs.js'
import {PictureLoop} from '../lib/units/tv-device/support/picture-loop.js'
import {TvStore} from '../lib/units/tv-device/support/tv-store.js'
import {encode} from '../lib/util/jwtutil.js'
import * as wire from '../lib/wire/wire.js'
import {ipk} from './fakes/ipk.js'
import {startFakeLgTv} from './fakes/lg-tv.js'
import {startBench} from './fakes/mercury.js'
import {freePort} from './fakes/ports.js'
import {startFakeRoku} from './fakes/roku.js'

const SECRET = 'farm secret'
const owner = {email: 'tester@example.com', name: 'Tester', group: 'group-of-tester'}
const TOKEN = encode({payload: {email: owner.email, name: owner.name}, secret: SECRET})

const until = async(check, what = String(check)) => {
    for (let tries = 0; !await check(); tries++) {
        assert.ok(tries < 300, `Never happened: ${what}`)
        await sleep(20)
    }
}

const withWorker = ({kind, startFake, upload, secret}, run) => async() => {
    const fake = await startFake()
    const dataDir = await mkdtemp(join(tmpdir(), 'tv-worker-'))
    const serial = fake.uuid || fake.serial
    if (kind === 'webos') {
        // The provider has paired it.
        const tv = new WebosTv({host: '127.0.0.1', store: new TvStore(dataDir), ports: fake.ports})
        await tv.open()
        await tv.pair({onPrompt: () => {}})
        tv.close()
    }
    const screenPort = await freePort()
    const bench = await startBench({
        command: [
            'tv-device', '--kind', kind, '--serial', serial, '--device-host', '127.0.0.1', '--provider', 'bench',
            '--data-dir', dataDir, '--screen-port', String(screenPort), '--public-ip', '127.0.0.1',
            '--screen-ws-url-pattern', 'wss://farm/d/bench/<%= publicPort %>/', '--heartbeat-interval', '300',
            '--reconnect-timeout', '3000'
        ],
        env: {
            SECRET, MERCURY_TV_SECRET: secret ?? '', MERCURY_TV_PORTS: JSON.stringify(fake.ports),
            PATH: `${fake.home || ''}:${process.env.PATH}`
        },
        upload
    })
    const channel = createHash('sha1').update(serial).digest('base64')
    const worker = {
        ...bench,
        ask: (type, body) => bench.ask(channel, type, body),
        send: (type, body) => bench.send(channel, type, body),
        join: async() => {
            await bench.send(channel, wire.GroupMessage, {owner, timeout: 60_000})
            await bench.next(wire.JoinGroupMessage)
        },
        leave: async() => {
            await bench.send(channel, wire.UngroupMessage)
            await bench.next(wire.LeaveGroupMessage)
        },

        /** The page with the screen. */
        watch: async({email = owner.email, token = encode({payload: {email, name: 'Viewer'}, secret: SECRET})} = {}) => {
            const socket = new WebSocket(`ws://127.0.0.1:${screenPort}`, [`access_token.${token}`])
            const viewer = {socket, messages: [], images: [], closed: once(socket, 'close')}
            socket.on('message', (data, isBinary) => isBinary ? viewer.images.push(data) : viewer.messages.push(JSON.parse(data)))
            await once(socket, 'open')
            return viewer
        }
    }
    try {
        await bench.next(wire.DeviceHeartbeatMessage)
        await until(() => /Started/.test(bench.log()), 'the worker started')
        await run({fake, worker, serial, screenPort})
    }
    finally {
        await bench.stop()
        await fake.stop()
        await rm(dataDir, {recursive: true, force: true})
    }
}

test('an LG TV is shown, controlled and left the way it was found', withWorker({
    kind: 'webos', startFake: () => startFakeLgTv({uuid: 'uuid-of-lg'}), upload: ipk('com.example.fresh'), secret: 'A1B2C3'
}, async({fake, worker, serial, screenPort}) => {
    await worker.send(wire.ProbeMessage)
    const identity = await worker.next(wire.DeviceIdentityMessage)
    assert.deepEqual(
        [identity.serial, identity.platform, identity.manufacturer, identity.model, identity.version, identity.macAddress],
        [serial, 'webOS', 'LG', 'OLED55C9PLA', '9.2.0', 'aa:bb:cc:00:00:03']
    )
    assert.equal(identity.display.url, `wss://farm/d/bench/${screenPort}/`)
    const capabilities = await worker.next(wire.CapabilitiesMessage)
    assert.deepEqual([capabilities.tv, capabilities.hasTouch], [true, true])

    // Nobody sees or controls it without a reservation.
    const forged = encode({payload: {email: owner.email}, secret: 'another secret'})
    for (const token of ['guess', '', 'a.b.c', forged]) {
        const stranger = await worker.watch({token})
        assert.equal((await stranger.closed)[0], 1008, `with the token "${token}"`)
    }
    fake.setPower('Active Standby')
    await worker.join()
    await until(() => fake.power === 'Active')
    const other = await worker.watch({email: 'other@example.com'})
    assert.equal((await other.closed)[0], 1008)
    assert.deepEqual(other.messages.map(({type}) => type), ['auth_error'])

    const viewer = await worker.watch()
    await until(() => viewer.messages.length === 2)
    assert.deepEqual(viewer.messages.map(({type}) => type), ['auth_success', 'orientation'])
    assert.equal(fake.pictures, 0, 'nobody asked for pictures yet')
    viewer.socket.send('size 640x360')
    viewer.socket.send('on')
    await until(() => viewer.images.length)
    assert.deepEqual(viewer.images[0], fake.picture)
    assert.deepEqual(viewer.messages.at(-1), {type: 'tv', picture: true, control: true})

    // The same picture is not sent twice, a new one is.
    await until(() => fake.pictures > 3)
    assert.equal(viewer.images.length, 1)
    fake.picture = Buffer.from([0xff, 0xd8, 0xff, 9])
    await until(() => viewer.images.length === 2)
    viewer.socket.send('off')
    await sleep(500)
    const {pictures} = fake
    await sleep(900)
    assert.equal(fake.pictures, pictures, 'a hidden page costs the TV nothing')

    // Clicks on the picture and keys from the page, the keyboard and the API.
    for (const [x, y] of [[0.5, 0.5], [0.05, 0.5], [0.95, 0.5], [0.5, 0.05], [0.5, 0.95]]) {
        await worker.send(wire.TouchDownMessage, {seq: 0, contact: 0, x, y})
    }
    await worker.send(wire.TouchDownMessage, {seq: 0, contact: 1, x: 0.5, y: 0.5})
    await worker.send(wire.KeyDownMessage, {key: 'back'})
    await worker.send(wire.KeyUpMessage, {key: 'back'})
    await worker.send(wire.KeyPressMessage, {key: 'home'})
    await until(() => fake.buttons.length === 7)
    assert.deepEqual(fake.buttons, ['ENTER', 'LEFT', 'RIGHT', 'UP', 'DOWN', 'BACK', 'HOME'])

    const lost = await worker.ask(wire.PasteMessage, {text: 'merhaba'})
    assert.deepEqual([lost.success, lost.data], [false, 'No text field is open on the TV; select one and press OK first'])
    fake.openTextField(true)
    await sleep(50)
    assert.equal((await worker.ask(wire.PasteMessage, {text: 'merhaba'})).success, true)
    await worker.send(wire.TypeMessage, {text: ' dünya'})
    await until(() => fake.text === 'merhaba dünya')

    assert.deepEqual((await worker.ask(wire.GetInstalledApplications)).content, {
        Netflix: 'netflix', 'Web Browser': 'com.webos.app.browser'
    })
    assert.equal((await worker.ask(wire.LaunchDeviceApp, {pkg: 'netflix'})).success, true)
    assert.equal(fake.front, 'netflix')
    assert.deepEqual((await worker.ask(wire.TerminateDeviceApp)).content, {result: true})
    assert.equal(fake.front, 'com.webos.app.home')
    assert.equal((await worker.ask(wire.BrowserOpenMessage, {url: 'https://example.com'})).success, true)
    assert.match((await worker.ask(wire.BrowserOpenMessage, {url: 'example.com/page'})).data, /only http and https/)
    assert.deepEqual(fake.opened, ['https://example.com'])

    fake.nextApp = 'com.example.fresh'
    assert.deepEqual(await worker.ask(wire.InstallMessage, {href: '/s/blob/1/fresh.ipk', launch: true, manifest: '', jwt: TOKEN}), {
        success: true, data: 'INSTALL_SUCCEEDED', content: {pkg: 'com.example.fresh'}
    })
    assert.deepEqual(worker.progress(), ['starting 0', 'pushing_app 50', 'installing_app 70', 'launching_app 95'])
    assert.equal((await worker.ask(wire.UninstallMessage, {packageName: 'com.example.fresh'})).success, true)

    const shot = await worker.ask(wire.ScreenCaptureMessage)
    assert.equal(shot.content.href, '/s/image/1/screen.jpg')
    assert.ok(worker.stored[0].includes(fake.picture))

    for (const [type, body, expected] of [
        [wire.RebootMessage, {}, /cannot be restarted/],
        [wire.LogcatStartMessage, {}, /no log/],
        [wire.ConnectStartMessage, {}, /no debugging connection/],
        [wire.ShellCommandMessage, {command: 'ls', timeout: 1000}, /no shell/],
        [wire.CopyMessage, {}, /no clipboard/]
    ]) {
        const {success, data} = await worker.ask(type, body)
        assert.equal(success, false)
        assert.match(data, expected)
    }
    // The page asks for it whenever it opens and would wait a minute.
    assert.equal((await worker.ask(wire.SdStatusMessage)).success, true)

    await worker.ask(wire.LaunchDeviceApp, {pkg: 'netflix'})
    await worker.leave()
    assert.equal((await viewer.closed)[0], 1000)
    await until(() => fake.front === 'com.webos.app.home')
    assert.ok(!worker.log().includes('A1B2C3'))
}))

test('a Roku is shown, controlled and left the way it was found', withWorker({
    kind: 'roku', startFake: () => startFakeRoku(), upload: Buffer.from('PK fresh'), secret: 'secret'
}, async({fake, worker, serial}) => {
    await worker.send(wire.ProbeMessage)
    const identity = await worker.next(wire.DeviceIdentityMessage)
    assert.deepEqual([identity.serial, identity.platform, identity.marketName, identity.product],
        [serial, 'Roku', 'Roku Ultra', 'Test <room> & lab'])

    fake.power = 'DisplayOff'
    await worker.join()
    await until(() => fake.power === 'PowerOn')
    fake.front = '12'
    const viewer = await worker.watch()
    await until(() => viewer.messages.length === 2)
    viewer.socket.send('on')
    await until(() => viewer.messages.length === 3)
    assert.deepEqual(viewer.messages.at(-1), {type: 'tv', picture: false, reason: 'app', app: 'Netflix', control: true})
    assert.match((await worker.ask(wire.ScreenCaptureMessage)).data, /shows only the app that was installed/)

    assert.deepEqual(await worker.ask(wire.InstallMessage, {href: '/s/blob/1/fresh.zip', launch: true, manifest: '', jwt: TOKEN}), {
        success: true, data: 'INSTALL_SUCCEEDED', content: {pkg: 'dev'}
    })
    await until(() => viewer.images.length)
    assert.deepEqual(viewer.messages.at(-1), {type: 'tv', picture: true, control: true})

    assert.equal((await worker.ask(wire.LogcatStartMessage)).success, true)
    await until(() => fake.readers())
    fake.print('BRIGHTSCRIPT: ERROR: roSGNode.AddFields: \u0007bad field')
    const entry = await worker.next(wire.DeviceLogcatEntryMessage)
    assert.deepEqual([entry.priority, entry.message], [6, 'BRIGHTSCRIPT: ERROR: roSGNode.AddFields: bad field'])

    assert.equal((await worker.ask(wire.LaunchDeviceApp, {pkg: '12?contentId=1&mediaType=movie'})).success, true)
    assert.deepEqual(fake.launches, ['12?contentId=1&mediaType=movie'])
    assert.match((await worker.ask(wire.BrowserOpenMessage, {url: 'https://example.com'})).data, /no web browser/)
    assert.equal((await worker.ask(wire.RebootMessage)).success, true)
    assert.equal(fake.restarts, 1)

    await worker.leave()
    await until(() => !fake.readers(), 'the log is closed')
    await until(() => fake.front === '')
    assert.ok(!worker.log().includes('secret'))
}))

test('the worker outlives a short break and ends when the TV stays away', withWorker({
    kind: 'webos', startFake: () => startFakeLgTv()
}, async({fake, worker}) => {
    fake.disconnect()
    await until(() => /Connected to the TV again/.test(worker.log()))
    assert.equal(fake.prompts, 1)
    assert.equal((await worker.ask(wire.LaunchDeviceApp, {pkg: 'netflix'})).success, true)

    await fake.stop()
    const [code] = await Promise.race([worker.ended, sleep(10_000).then(() => ['still running'])])
    assert.equal(code, 1, worker.log())
    assert.match(worker.log(), /The TV is off or left the network/)
}))

for (const [kind, startFake, app, home] of [
    ['webos', () => startFakeLgTv(), 'netflix', 'com.webos.app.home'],
    ['roku', () => startFakeRoku(), '12', '']
]) {
    test(`a ${kind} worker ends with its provider and leaves nothing open`, withWorker({kind, startFake}, async({fake, worker}) => {
        await worker.join()
        await worker.ask(wire.LaunchDeviceApp, {pkg: app})
        assert.equal(fake.front, app)
        worker.abandon()
        const [code] = await Promise.race([worker.ended, sleep(10_000).then(() => ['still running'])])
        assert.equal(code, 0, worker.log())
        assert.equal(fake.front, home)
    }))
}

test('viewers share one series of pictures', async() => {
    let taken = 0
    let missing = null
    const warnings = []
    const tv = {
        notice: '',
        pictureIntervalMs: 30,
        picture: async() => {
            taken += 1
            if (missing === 'broken') {
                throw new Error('no answer')
            }
            return missing ? {missing} : {image: Buffer.from([taken])}
        }
    }
    const loop = new PictureLoop({tv, log: {warn: (...args) => warnings.push(args)}})
    const watch = () => {
        const viewer = {images: [], states: [], show: image => viewer.images.push(image[0]), tell: state => viewer.states.push(state)}
        loop.add(viewer)
        return viewer
    }
    const first = watch()
    await until(() => first.images.length === 3)
    const second = watch()
    assert.deepEqual(second.images, [first.images.at(-1)], 'a new viewer sees the last picture at once')
    await until(() => second.images.length === 3)
    assert.ok(taken <= first.images.length + 1)

    missing = 'app'
    await until(() => first.states.at(-1).reason === 'app')
    assert.deepEqual(first.states, [
        {picture: true, reason: undefined, app: undefined, control: true}, {picture: false, reason: 'app', app: undefined, control: true}
    ])
    // Without a picture it asks rarely, unless something was done on the TV.
    const before = taken
    await sleep(300)
    assert.equal(taken, before)
    loop.hurry()
    await until(() => taken === before + 1)

    missing = 'broken'
    loop.hurry()
    await until(() => first.states.at(-1).reason === 'failed')
    assert.equal(warnings.length, 1)
    loop.delete(first)
    loop.delete(second)
    await sleep(50)
    const stopped = taken
    await sleep(150)
    assert.equal(taken, stopped)
})

test('keeps apps with the same name apart', () => {
    assert.deepEqual(idsByName([{id: 'a', name: 'Demo'}, {id: 'b', name: 'Demo'}, {id: 'c', name: 'Other'}]), {
        Demo: 'a', 'Demo (b)': 'b', Other: 'c'
    })
})

test('sorts the lines of a Roku by how bad they are', () => {
    assert.deepEqual([
        'BRIGHTSCRIPT: ERROR: roUrlTransfer', 'Backtrace:', '=== Warning: slow ===', 'Running dev \'App\'', 'mirrored'
    ].map(priorityOf), [6, 6, 5, 4, 4])
})
