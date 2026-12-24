import assert from 'node:assert/strict'
import {EventEmitter, once} from 'node:events'
import {mkdtemp, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {PassThrough} from 'node:stream'
import test from 'node:test'
import {KeyCodesMap} from '@u4/adbkit'
import formFactor, {hasTvFeature, isTvCharacteristic} from '../lib/units/device/support/form-factor.js'
import browser from '../lib/units/device/plugins/browser.js'
import install, {launcherEntry} from '../lib/units/device/plugins/install.js'
import service from '../lib/units/device/plugins/service.js'
import solo from '../lib/units/device/plugins/solo.js'
import serviceResource from '../lib/units/device/resources/service.js'
import {DelimitedStream} from '../lib/wire/messagestream.js'
import {WireRouter} from '../lib/wire/router.js'
import wireutil from '../lib/wire/util.js'
import {
    BrowserOpenMessage, CapabilitiesMessage, DeviceIdentityMessage, Envelope, InstallMessage, KeyPressMessage, ProbeMessage,
    TransactionDoneMessage
} from '../lib/wire/wire.js'

const PHONE_FEATURES = 'feature:reqGlEsVersion=0x30002\nfeature:android.hardware.touchscreen\nfeature:android.software.leanback_only_not_really\n'

test('a TV is recognised by its build characteristics or its features', () => {
    for (const tv of ['tv', 'nosdcard,tv', 'tv,nosdcard']) assert.equal(isTvCharacteristic(tv), true, tv)
    for (const other of ['', undefined, 'default', 'tablet,nosdcard', 'emulator', 'tvos']) {
        assert.equal(isTvCharacteristic(other), false, String(other))
    }
    for (const feature of ['android.software.leanback', 'android.hardware.type.television', 'amazon.hardware.fire_tv']) {
        assert.equal(hasTvFeature(`${PHONE_FEATURES}feature:${feature}\r\nfeature:android.hardware.wifi\n`), true, feature)
    }
    assert.equal(hasTvFeature(PHONE_FEATURES), false)
})

test('the features are read only when the characteristics do not settle it, and a failure means a phone', async() => {
    const commands = []
    const detect = (characteristics, features) => formFactor.invoke({serial: 'x'}, {
        getDevice: () => ({execOut: async command => {
            commands.push(command)
            return features()
        }})
    }, {'ro.build.characteristics': characteristics})

    assert.deepEqual(await detect('tv', () => assert.fail('not needed')), {tv: true})
    assert.deepEqual(commands, [])
    assert.deepEqual(await detect('emulator', () => 'feature:android.software.leanback\n'), {tv: true})
    assert.deepEqual(await detect('default', () => PHONE_FEATURES), {tv: false})
    assert.deepEqual(await detect(undefined, () => { throw new Error('closed') }), {tv: false})
    assert.deepEqual(commands, Array(3).fill('pm list features'))
})

const probe = async tv => {
    const router = new WireRouter()
    const sent = []
    await solo.invoke({serial: 'tv-1'}, {subscribe() {}}, {send: ([, data]) => sent.push(data)}, router, {
        platform: 'Android', manufacturer: 'Sony', model: 'BRAVIA', version: '14', abi: 'arm64-v8a', sdk: '34',
        display: {id: 0, width: 1920, height: 1080, rotation: 0, xdpi: 1, ydpi: 1, fps: 60, density: 2, secure: true, url: 'x'},
        phone: {}
    }, {tv})
    const received = []
    router.handler()('channel', wireutil.pack(ProbeMessage, {}))
    const reader = new WireRouter()
        .on(DeviceIdentityMessage, (channel, message) => received.push(['identity', message.model]))
        .on(CapabilitiesMessage, (channel, message) => received.push(['capabilities', message]))
        .handler()
    sent.forEach(data => reader('global', data))
    return received
}

test('a TV reports itself as one after its identity, a phone does not', async() => {
    const [identity, [kind, capabilities]] = await probe(true)
    assert.deepEqual(identity, ['identity', 'BRAVIA'])
    assert.equal(kind, 'capabilities')
    assert.deepEqual({...capabilities}, {serial: 'tv-1', hasTouch: true, hasCursor: false, tv: true})
    assert.deepEqual(await probe(false), [['identity', 'BRAVIA']])
})

test('a page that asks the device to report itself hears when it has, Mercury itself needs no answer', async() => {
    const router = new WireRouter()
    const receivers = []
    const {channel} = await solo.invoke({serial: 'phone-1'}, {subscribe() {}}, {send: ([to]) => receivers.push(to)}, router,
        {display: {}, phone: {}}, {tv: false})
    router.handler()(channel, wireutil.pack(ProbeMessage, {}))
    assert.deepEqual(receivers.splice(0), [wireutil.global])
    router.handler()(channel, wireutil.pack(ProbeMessage, {}, 'tx.1'))
    assert.deepEqual(receivers, [wireutil.global, 'tx.1'])
})

const PHONE_ENTRY = [{name: '.Phone'}]
const TV_ENTRY = [{name: '.Tv'}]
const manifest = (launcherActivities, leanbackLauncherActivities) => ({
    package: 'com.example', application: {launcherActivities, leanbackLauncherActivities}
})

test('a TV opens the TV entry of an app, a phone the regular one, and either opens the only one', () => {
    const name = (app, tv) => launcherEntry(app, tv)?.activities[0].name
    assert.equal(name(manifest(PHONE_ENTRY, TV_ENTRY), true), '.Tv')
    assert.equal(name(manifest(PHONE_ENTRY, TV_ENTRY), false), '.Phone')
    assert.equal(name(manifest([], TV_ENTRY), true), '.Tv')
    assert.equal(name(manifest([], TV_ENTRY), false), '.Tv')
    assert.equal(name(manifest(PHONE_ENTRY, []), true), '.Phone')
    // API installs send a manifest without entries.
    assert.equal(name(manifest([]), true), undefined)
})

test('installing a TV app opens it through the TV launcher category', async t => {
    const dir = await mkdtemp(path.join(tmpdir(), 'mercury-tv-'))
    t.after(() => rm(dir, {recursive: true, force: true}))
    await writeFile(path.join(dir, 'app.apk'), 'apk')
    const started = new EventEmitter()
    const device = {
        push: async() => Object.assign(new EventEmitter(), {waitForEnd: async() => {}}),
        shell: async() => {
            const out = new PassThrough()
            out.end('Success\n')
            return out
        },
        execOut: async() => 'Success',
        stat: async() => ({size: 3}),
        startActivity: async activity => started.emit('activity', activity)
    }
    const router = new WireRouter()
    await install.invoke({serial: 'tv-1'}, {getDevice: () => device}, router, {send() {}}, {
        download: async() => ({path: path.join(dir, 'app.apk'), cleanup() {}})
    }, {tv: true})
    const opened = once(started, 'activity', {signal: AbortSignal.timeout(5000)})
    router.handler()('channel', wireutil.pack(InstallMessage, {
        href: '/app.apk', launch: true, manifest: JSON.stringify(manifest([], TV_ENTRY)), installFlags: [], isApi: false, jwt: ''
    }))
    const [activity] = await opened
    assert.equal(activity.component, 'com.example/.Tv')
    assert.deepEqual(activity.category, ['android.intent.category.LEANBACK_LAUNCHER'])
})

test('the page hears that a TV without a browser does not open a web address', async() => {
    const opened = []
    const apps = {
        'https://example.com': 'com.android.tv.frameworkpackagestubs/.Stubs$BrowserStub',
        'shop://cart': 'com.example.shop/.Main'
    }
    const device = {
        execOut: async command => apps[command.at(-1)] || Promise.reject(new Error('cmd: not found')),
        startActivity: async({data}) => opened.push(data)
    }
    const open = async(url, {tv = true, chosen = null} = {}) => {
        const router = new WireRouter()
        const answers = new EventEmitter()
        await browser.invoke({serial: 'tv-1'}, router, {
            send: ([channel, data]) => answers.emit(String(channel), Envelope.fromBinary(data).message)
        }, {getDevice: () => device}, Object.assign(new EventEmitter(), {getBrowsers: async() => ({selected: false, apps: []})}), {tv})
        const answered = once(answers, 'tx', {signal: AbortSignal.timeout(5000)})
        router.handler()('solo', wireutil.pack(BrowserOpenMessage, {url, browser: chosen || undefined}, 'tx'))
        return TransactionDoneMessage.fromBinary((await answered)[0].value).success
    }

    assert.equal(await open('https://example.com'), false)
    assert.deepEqual(opened, [])
    // An installed browser that the user chose, a link of an app, an old TV that cannot tell, and a phone.
    assert.equal(await open('https://example.com', {chosen: 'org.mozilla.tv/.Main'}), true)
    assert.equal(await open('shop://cart'), true)
    assert.equal(await open('http://192.168.1.2'), true)
    assert.equal(await open('https://example.com', {tv: false}), true)
    assert.deepEqual(opened, ['https://example.com', 'shop://cart', 'http://192.168.1.2', 'https://example.com'])
    // Without a "//" it is a web address, unless it is one of the links that never have it.
    for (const link of ['example.com:8080', 'mailto:info@example.com', 'tel:112']) {
        assert.equal(await open(link, {tv: false}), true)
    }
    assert.deepEqual(opened.slice(4), ['http://example.com:8080', 'mailto:info@example.com', 'tel:112'])
})

const startService = async(t, tv, {router = new WireRouter(), wire = {}, agent = new PassThrough(), answer = ''} = {}) => {
    t.mock.timers.enable({apis: ['setTimeout']})
    const commands = []
    const device = {shell: async() => empty(), execOut: async command => {
        commands.push(command)
        return Buffer.from(answer)
    }}
    const empty = () => {
        const out = new PassThrough()
        out.end()
        return out
    }
    let ready = false
    const started = service.invoke({serial: 'tv-1'}, {getDevice: () => device}, router,
        {send() {}}, {level: 34}, {wire, path: '', main: '', startIntent: {action: '', component: ''}}, {
            killProcsByComm: async() => {}, ensureUnusedLocalSocket: async() => {},
            waitForLocalSocket: async name => name.includes('agent') ? agent : new PassThrough(),
            executeShellCommand: async command => commands.push(command)
        }, {tv}).then(() => {
        ready = true
    })
    while (!ready) {
        t.mock.timers.tick(3000)
        await new Promise(setImmediate)
    }
    await started
    t.mock.timers.reset()
    return commands
}

const press = async(t, tv, answer) => {
    const {wire} = await serviceResource.invoke({serial: 'x'}, {getDevice: () => ({shell: async command => {
        const out = new PassThrough()
        out.end(String(command).startsWith('pm,path') ? 'package:/base.apk\n' : '3.0.0\n')
        return out
    }})})
    const router = new WireRouter()
    const agent = new PassThrough()
    const pressed = []
    agent.pipe(new DelimitedStream()).on('data', data => {
        const {type, message} = wire.Envelope.decode(data)
        assert.equal(type, wire.MessageType.DO_KEYEVENT)
        pressed.push(wire.KeyEventRequest.decode(message).keyCode)
    })
    const commands = await startService(t, tv, {router, wire, agent, answer})
    commands.splice(0)
    for (const key of ['mute', 'camera', 'search', 'home']) {
        router.handler()('solo', wireutil.pack(KeyPressMessage, {key}))
    }
    while (!pressed.includes(KeyCodesMap.KEYCODE_HOME)) {
        await new Promise(setImmediate)
    }
    return {pressed, commands}
}

test('muting silences the sound, and a phone opens its camera and its search instead of pressing keys it ignores', async t => {
    const {KEYCODE_VOLUME_MUTE, KEYCODE_CAMERA, KEYCODE_SEARCH, KEYCODE_HOME} = KeyCodesMap
    const camera = 'am start -a android.media.action.STILL_IMAGE_CAMERA'
    const search = 'am start -a android.search.action.GLOBAL_SEARCH'

    assert.deepEqual(await press(t, false, 'Starting: Intent { act=... }\n'), {
        pressed: [KEYCODE_VOLUME_MUTE, KEYCODE_HOME], commands: [camera, search]
    })
    assert.deepEqual(await press(t, false, 'Error: Activity not started, unable to resolve Intent { act=... }\n'), {
        pressed: [KEYCODE_VOLUME_MUTE, KEYCODE_CAMERA, KEYCODE_SEARCH, KEYCODE_HOME], commands: [camera, search]
    })
    assert.deepEqual(await press(t, true, ''), {
        pressed: [KEYCODE_VOLUME_MUTE, KEYCODE_CAMERA, KEYCODE_SEARCH, KEYCODE_HOME], commands: []
    })
})

test('the power key is pressed on a phone when its worker starts, never on a TV', async t => {
    assert.ok((await startService(t, false)).includes('input keyevent 26'))
    const commands = await startService(t, true)
    assert.ok(commands.length > 0)
    assert.equal(commands.some(command => command.includes('keyevent')), false)
})
