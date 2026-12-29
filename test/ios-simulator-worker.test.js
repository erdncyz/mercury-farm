import assert from 'node:assert/strict'
import {EventEmitter, once} from 'node:events'
import {existsSync} from 'node:fs'
import {mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {setImmediate} from 'node:timers/promises'
import {fileURLToPath, pathToFileURL} from 'node:url'
import sharp from 'sharp'
import clipboard from '../lib/units/ios-device/plugins/clipboard.js'
import devicelog from '../lib/units/ios-device/plugins/devicelog.js'
import {ManualControl} from '../lib/units/ios-device/plugins/native/control.js'
import {Idb, IdbCapture} from '../lib/units/ios-device/plugins/native/idb.js'
import simulator, {moveHinge} from '../lib/units/ios-device/plugins/simulator.js'
import {isLandscapeVideo} from '../lib/units/ios-device/plugins/util/h264-size.js'
import {SimulatorFiles} from '../lib/units/ios-device/plugins/util/simulator-files.js'
import {parseSimulatorLogLine} from '../lib/units/ios-device/plugins/util/syslog.js'
import {upright} from '../lib/units/ios-device/plugins/util/upright.js'
import {WireRouter} from '../lib/wire/router.js'
import wireutil from '../lib/wire/util.js'
import {
    CopyMessage, DeviceLogcatEntryMessage, DevicePoseMessage, Envelope, LogcatStartMessage, LogcatStopMessage, TransactionDoneMessage
} from '../lib/wire/wire.js'
import {useFakeXcrun, useSimulatorHome} from './fakes/simulator.js'

const SERIAL = 'BFC10894-124B-4699-AE76-E6580AB73C1E'
// The headers of two videos: Safari held in landscape on iOS 18.6, and the upright screen of iOS 26.5.
const LANDSCAPE = '0000000127640032ac1314280280095eee6a021a020f080422a00000000128ee3cb0'
const UPRIGHT = '0000000127640032ac13142404c0149e6a9a80868083c20108980000000128ee3cb0'

/** Manual control of a simulator whose idb answers as `idb` says. */
const control = idb => {
    const group = Object.assign(new EventEmitter(), {isAutomation: () => false, get: async() => ({})})
    return new ManualControl({serial: SERIAL, isSimulator: true, nativeDevice: idb}, group)
}

test('text goes in with the keys of the simulator, and what has no key is pasted', async t => {
    const calls = await useFakeXcrun(t, 'echo "$@ <$(cat)>" >> "$calls"')
    const pressed = []
    const manual = control({
        hid: async(...events) => {
            const [{text}] = events
            if (text && /[^ -~]/.test(text.text)) {
                throw Object.assign(new Error('No keycode found'), {code: 3})
            }
            pressed.push(...events.map(({text: typed, press}) => typed?.text ?? [press.action.key.keycode, press.direction]))
        }
    })
    const paste = [[227, 0], [25, 0], [25, 1], [227, 1]]

    await manual.type('hello')
    assert.deepEqual(pressed.splice(0), ['hello'])
    assert.deepEqual(await calls(), [])

    await manual.type('\u011f\u00fc \u{1F680}')
    assert.deepEqual(pressed.splice(0), paste)
    // Return would send a message instead of starting a new line.
    await manual.type('two\tcells')
    assert.deepEqual(pressed.splice(0), paste)
    assert.deepEqual(await calls(), ['\u011f\u00fc \u{1F680}', 'two\tcells'].map(text =>
        `devicectl device pasteboard copy --device ${SERIAL} --quiet <${text}>`))

    manual.device.hid = async() => {
        throw Object.assign(new Error('Connection dropped'), {code: 14})
    }
    await assert.rejects(manual.type('hello'), /Connection dropped/)
})

test('the page is told why the clipboard could not be read', async() => {
    const router = new WireRouter()
    const sent = new EventEmitter()
    const push = {send: ([channel, data]) => sent.emit(channel, Envelope.fromBinary(data).message)}
    const get = async() => {
        throw new Error('WebDriverAgent could not come to the front')
    }
    await clipboard.invoke({serial: SERIAL, wdaClipboard: {get}}, router, push)
    const answered = once(sent, 'tx')
    router.handler()('tx', wireutil.pack(CopyMessage, {}))
    const [{value}] = await answered
    const {success, data} = TransactionDoneMessage.fromBinary(value)
    assert.deepEqual([success, data], [false, 'WebDriverAgent could not come to the front'])
})

test('the pasteboard is reached with simctl only where devicectl does not know simulators', async t => {
    const calls = await useFakeXcrun(t, 'echo "$@" >> "$calls"\n[ "$1" = simctl ] && echo old')
    assert.equal(await control({}).clipboard(), 'old\n')
    assert.deepEqual(await calls(), [
        `devicectl device pasteboard paste --device ${SERIAL} --quiet`, `simctl pbpaste ${SERIAL}`
    ])
})

test('Unlock opens the lock screen, and at least wakes a screen idb cannot unlock', async() => {
    const events = []
    const manual = control({
        request: async(method, input) => events.push([method, input]),
        hid: async event => events.push(event.press.action.button)
    })
    await manual.unlock()
    assert.deepEqual(events.splice(0), [['lockScreen', {action: 2}]])
    manual.device.request = async() => {
        throw new Error('Unimplemented')
    }
    await manual.unlock()
    assert.deepEqual(events, [{button: 1}])
})

test('the video tells whether an app is in landscape', () => {
    assert.equal(isLandscapeVideo(Buffer.from(LANDSCAPE, 'hex')), true)
    assert.equal(isLandscapeVideo(Buffer.from(UPRIGHT, 'hex')), false)
    for (const other of ['', '00000001', '0000000165888400', '0000000128ee3cb0', '0000000127640032']) {
        assert.equal(isLandscapeVideo(Buffer.from(other, 'hex')), null, other)
    }
})

test('a runtime that names no displays is turned as its video is', async() => {
    const idb = new Idb(SERIAL)
    let target = {screenDimensions: {width: 1179, height: 2556, density: 3}}
    let orientation = 3
    idb.request = async method => method === 'describe' ? {targetDescription: {udid: SERIAL, ...target}} : {orientation}
    const upright = {width: 1179, height: 2556, scale: 3, rotation: 0, asleep: false}

    assert.deepEqual(await idb.display(), upright)
    idb.landscape = false
    assert.deepEqual(await idb.display(), upright)
    idb.landscape = true
    assert.deepEqual(await idb.display(), {width: 2556, height: 1179, scale: 3, rotation: 90, asleep: false})
    orientation = 4
    assert.deepEqual(await idb.display(), {width: 2556, height: 1179, scale: 3, rotation: 270, asleep: false})
    // An iPad stands and lies with the same screen.
    target = {screenDimensions: {width: 2752, height: 2064, density: 2}}
    assert.deepEqual(await idb.display(), {width: 2752, height: 2064, scale: 2, rotation: 270, asleep: false})

    // iOS 27 names its displays, already turned. The video of a moment ago says nothing about them.
    target = {displays: [{active: true, integrated: true, width: 1206, height: 2622, density: 3}]}
    assert.deepEqual(await idb.display(), {width: 1206, height: 2622, scale: 3, rotation: 0, asleep: false})
})

test('a simulator tells with its display whether it is locked', async() => {
    const idb = new Idb(SERIAL)
    let lock = {locked: true}
    idb.request = async(method, input) => {
        if (method === 'lockScreen') {
            assert.deepEqual(input, {action: 0}, 'a question changes nothing')
            return lock
        }
        return {targetDescription: {udid: SERIAL, screenDimensions: {width: 1206, height: 2622, density: 3}}}
    }
    assert.equal((await idb.display()).asleep, true)
    // idb leaves out what is false.
    lock = {}
    assert.equal((await idb.display()).asleep, false)
})

test('the inner screen of an iPhone Duo is turned as the phone is held', async() => {
    const idb = new Idb(SERIAL)
    let orientation = 1
    let active = 1
    let flat = false
    idb.request = async(method, input) => {
        if (method === 'setOrientation') {
            orientation = [1, 2, 3, 4][input.orientation]
            return {}
        }
        if (method === 'getOrientation') {
            return {orientation: flat ? 5 : orientation}
        }
        const inner = orientation < 3 ? {width: 2853, height: 2007} : {width: 2007, height: 2853}
        return {targetDescription: {udid: SERIAL, screenDimensions: {width: 1398, height: 2034, density: 3}, displays: [
            {integrated: true, active: active === 0, width: 1398, height: 2034, density: 3},
            {integrated: true, active: active === 1, density: 3, ...inner}
        ]}}
    }
    const {rotation: upright} = await idb.display()
    assert.equal(upright, 90)

    // Four quarter turns to the left, each of them on what the last one led to.
    const seen = []
    for (let turn = 0; turn < 4; turn++) {
        await idb.rotate(((await idb.display()).rotation + 90) % 360)
        const {width, height, rotation} = await idb.display()
        seen.push([orientation, width > height, rotation])
    }
    assert.deepEqual(seen, [[3, false, 180], [2, true, 270], [4, false, 0], [1, true, 90]])
    flat = true
    assert.equal((await idb.display()).rotation, 90)
    orientation = 4
    assert.equal((await idb.display()).rotation, 0)

    // Closed, it is a phone like any other.
    Object.assign(idb, {landscape: null})
    flat = false
    active = 0
    orientation = 1
    assert.equal((await idb.display()).rotation, 0)
    await idb.rotate(0)
    assert.equal(orientation, 1)
})

test('an iPhone Duo that comes up with both screens lit is folded once, and one goes out', async() => {
    const outer = {width: 1398, height: 2034, density: 3}
    const duo = (options, angle) => {
        const idb = new Idb(SERIAL, options)
        const moves = []
        idb.request = async(method, input) => {
            if (method === 'setHingeAngle') {
                moves.push(input)
                return {}
            }
            if (method === 'hingeAngle') {
                return angle ? {angle} : {}
            }
            const displays = moves.length > 1 ? [{integrated: true, active: true, ...outer}] : []
            return {targetDescription: {udid: SERIAL, screenDimensions: outer, displays}}
        }
        return {idb, moves}
    }
    const screen = {width: 1398, height: 2034, scale: 3, rotation: 0, asleep: false}

    const {idb, moves} = duo({foldable: true})
    assert.deepEqual(await Promise.all([idb.display(), idb.display()]), [screen, screen])
    assert.deepEqual(moves, [{angle: 180}, {angle: 0, confirm: true}])

    // From now on this is a fold that takes long. The hinge belongs to the user.
    moves.length = 0
    assert.deepEqual(await idb.display(), screen)
    assert.deepEqual(moves, [])

    const open = duo({foldable: true}, 180)
    await open.idb.display()
    assert.deepEqual(open.moves, [{angle: 0}, {angle: 180, confirm: true}])

    // Any iPhone before iOS 27 names no screens either.
    const plain = duo({})
    await plain.idb.display()
    assert.deepEqual(plain.moves, [])
})

test('an iPhone Duo that sleeps is woken before it is folded', async() => {
    const router = new WireRouter()
    const {promise: answered, resolve: send} = Promise.withResolvers()
    const did = []
    await simulator.invoke({
        serial: SERIAL,
        isSimulator: true,
        foldable: true,
        control: {enqueue: action => action(), lift: async() => did.push('lift'), wake: async() => did.push('wake')},
        nativeDevice: {request: async(method, {angle}) => did.push(`${method} ${angle}`)},
        refreshDisplay: async() => did.push('look')
    }, router, {send})
    router.handler()('txn', wireutil.pack(DevicePoseMessage, {pose: 'closed'}))
    assert.equal((await answered)[0], 'txn')
    assert.deepEqual(did, ['lift', 'wake', 'setHingeAngle 0', 'look'])
})

test('half open, the hinge has arrived once it stands still near its angle', async() => {
    const asked = []
    const hinge = (...angles) => ({request: async(method, input) => {
        asked.push(input ? {...input} : method)
        return method === 'hingeAngle' ? {angle: angles.length > 1 ? angles.shift() : angles[0]} : {}
    }})
    // Its last report on the way up, which idb takes for one that has not arrived.
    await moveHinge(hinge(0, 60, 121.4), 'partial')
    assert.deepEqual(asked.splice(0), [{angle: 128}, ...Array(4).fill('hingeAngle')])
    await assert.rejects(moveHinge(hinge(0), 'partial'), /The hinge stopped at 0 degrees/)
    asked.length = 0
    await moveHinge(hinge(), 'open')
    assert.deepEqual(asked, [{angle: 180, confirm: true}])
})

/** A simulator behind the stand-in for idb_companion. */
const withCompanion = async t => {
    const folder = await mkdtemp(join(tmpdir(), 'mercury-idb-test-'))
    const {IOS_IDB_COMPANION: before} = process.env
    t.after(async() => {
        process.env.IOS_IDB_COMPANION = before ?? ''
        await rm(folder, {recursive: true, force: true})
    })
    const companion = process.env.IOS_IDB_COMPANION = join(folder, 'idb_companion')
    const fake = fileURLToPath(new URL('fakes/idb-companion.js', import.meta.url))
    await writeFile(companion, `#!/bin/sh\nexec '${process.execPath}' '${fake}' "$@"\n`, {mode: 0o755})
    const idb = new Idb(SERIAL)
    t.after(() => idb.close())
    return idb
}

test('nothing of the companion stays behind, even when it ends after its worker', async t => {
    const idb = await withCompanion(t)
    assert.deepEqual(await idb.display(), {width: 1206, height: 2622, scale: 3, rotation: 0, asleep: false})
    const {dir, child} = idb
    assert.ok(existsSync(dir))
    await idb.close()
    assert.ok(!existsSync(dir))
    assert.equal(child.exitCode, null)
    await once(child, 'close')
})

test('idb stops encoding with every viewer that leaves the screen of a simulator', async t => {
    const idb = await withCompanion(t)
    const encoding = async() => Number((await idb.describe()).target.name)
    const watch = () => new IdbCapture({idb, serial: SERIAL, nativeFrameRate: 60, nativeBitrate: 4000000})
    const leave = async capture => {
        const {call} = capture
        capture.stop()
        const [{code}] = await once(call, 'status')
        assert.equal(code, 0, 'the call ended and was not cancelled')
    }
    const first = watch()
    const second = watch()
    assert.deepEqual(await first.start(), {
        name: SERIAL, source: 'idb', width: 1206, height: 2622, scale: 3, rotation: 0, asleep: false
    })
    await second.start()
    assert.equal(await encoding(), 2)
    await leave(first)
    assert.equal(await encoding(), 1)
    await leave(second)
    assert.equal(await encoding(), 0)

    // Left before the first picture was there.
    const early = watch()
    const started = assert.rejects(early.start(), /cancelled/)
    while (!early.call) {
        await setImmediate()
    }
    await leave(early)
    await started
    assert.equal(await encoding(), 0)
})

test('a video idb does not end is cancelled after a while, and one that has failed is left alone', async t => {
    const sent = []
    const call = Object.assign(new EventEmitter(), {
        write: message => sent.push(Object.keys(message)[0]), end: () => {}, cancel: () => sent.push('cancel')
    })
    const watch = async() => {
        const idb = {connect: async() => ({videoStream: () => call}), display: async() => ({width: 1206, height: 2622})}
        const capture = new IdbCapture({idb, serial: SERIAL})
        const started = capture.start()
        await setImmediate()
        call.emit('data', {payload: {data: Buffer.from(UPRIGHT + '0000000165888400', 'hex')}})
        await started
        return capture
    }
    t.mock.timers.enable({apis: ['setTimeout']})
    const deaf = await watch()
    deaf.stop()
    deaf.stop()
    t.mock.timers.tick(4999)
    assert.deepEqual(sent, ['start', 'stop'])
    t.mock.timers.tick(1)
    assert.deepEqual(sent.splice(0), ['start', 'stop', 'cancel'])
    call.removeAllListeners()

    const broken = await watch()
    const failed = once(broken, 'error')
    call.emit('error', new Error('Connection dropped'))
    assert.match((await failed)[0].message, /Connection dropped/)
    t.mock.timers.tick(5000)
    assert.deepEqual(sent, ['start'])
})

test('the screenshot of an app in landscape is not lying on its side', async() => {
    // Red at the top of the panel, the rest of it blue.
    const panel = await sharp({create: {width: 20, height: 40, channels: 3, background: 'blue'}})
        .composite([{input: {create: {width: 20, height: 10, channels: 3, background: 'red'}}, top: 0, left: 0}]).png().toBuffer()
    const redSide = async png => {
        const {data, info} = await sharp(png).raw().toBuffer({resolveWithObject: true})
        const isRed = (x, y) => data[(y * info.width + x) * info.channels] > 200
        const {width, height} = info
        const sides = {top: [width / 2, 1], left: [1, height / 2], right: [width - 2, height / 2]}
        return [width, height, Object.keys(sides).find(side => isRed(...sides[side]))]
    }
    assert.deepEqual(await redSide(await upright(panel, 90)), [40, 20, 'left'])
    assert.deepEqual(await redSide(await upright(panel, 270)), [40, 20, 'right'])
    assert.equal(await upright(panel, 0), panel)
    assert.equal(await upright(panel), panel)
    // Already the way it is read, as an iPhone sends it.
    const turned = await upright(panel, 90)
    assert.equal(await upright(turned, 90), turned)
    assert.deepEqual(await upright(Buffer.from('no picture'), 90), Buffer.from('no picture'))
})

test('the files of a simulator are its apps, crash reports, photos and stored data', async t => {
    const home = await useSimulatorHome(t, SERIAL)
    const data = join(home, 'Library/Developer/CoreSimulator/Devices', SERIAL, 'data')
    const app = join(data, 'Containers/Data/Application/1')
    const reports = join(home, 'Library/Logs/DiagnosticReports')
    await Promise.all([join(app, 'Documents'), reports, join(home, 'Library/Logs/CoreSimulator', SERIAL)].map(folder =>
        mkdir(folder, {recursive: true})))
    await Promise.all([
        writeFile(join(app, 'Documents/notes.txt'), 'hello'),
        writeFile(join(home, 'private.txt'), 'of the Mac'),
        writeFile(join(home, 'Library/Logs/CoreSimulator', SERIAL, 'system.log'), 'log'),
        writeFile(join(reports, 'Shop.ips'), `{"procPath": "/Users/x/Library/Developer/CoreSimulator/Devices/${SERIAL}/data/Shop"}`),
        writeFile(join(reports, 'Finder.ips'), '{"procPath": "/System/Library/CoreServices/Finder.app"}'),
        symlink(home, join(app, 'Documents/home')),
        symlink(join(home, 'gone'), join(app, 'Documents/nowhere')),
        symlink(join(home, 'Library/Logs/CoreSimulator', SERIAL), join(data, 'Logs'))
    ])
    const files = new SimulatorFiles(SERIAL, {apps: async() => [['com.example.shop', app]]})
    const names = async path => (await files.list(path)).map(({name}) => name).sort()

    assert.deepEqual(await names('/'), ['application', 'crashes', 'media', 'root'])
    assert.deepEqual(await names('/application'), ['com.example.shop'])
    assert.deepEqual(await names('/application/com.example.shop/Documents'), ['home', 'notes.txt'])
    assert.deepEqual(await names('/crashes'), ['Shop.ips'])
    assert.deepEqual(await names('/media/'), ['photo.jpg'])
    assert.deepEqual(await names('/root/Logs'), ['system.log'])

    const [note] = (await files.list('/application/com.example.shop/Documents')).filter(({name}) => name === 'notes.txt')
    assert.equal(note.size, 5)
    assert.equal(note.mode & 0o170000, 0o100000)
    assert.ok(Date.now() - Date.parse(note.mtime) < 60_000)

    assert.equal(await readFile(await files.locate('/application/com.example.shop/Documents/notes.txt'), 'utf8'), 'hello')
    assert.match(await readFile(await files.locate('/crashes/Shop.ips'), 'utf8'), /Shop/)
    // Nothing else of the Mac, whichever way it is asked for.
    for (const path of [
        '/application/com.example.shop/Documents/home', '/application/com.example.shop/Documents/home/private.txt',
        '/root/../../../../../../private.txt', '/media/../../../../../../../private.txt', '/crashes/Finder.ips',
        '/crashes/../DiagnosticReports/Finder.ips', '/application/com.example.other/x', '/private.txt', '/media/none.jpg'
    ]) {
        await assert.rejects(files.locate(path), /No such file or folder/, path)
        await assert.rejects(files.list(path), /No such file or folder/, path)
    }
})

test('the apps of a simulator are those simctl knows a folder of', async t => {
    await useSimulatorHome(t, SERIAL)
    const folder = pathToFileURL('/tmp/My App/').href
    await useFakeXcrun(t, `cat <<'END'
{ "com.example.shop" = { DataContainer = "${folder}"; }; "com.apple.Widget" = { Bundle = "file:///x"; }; }
END`)
    assert.deepEqual((await new SimulatorFiles(SERIAL).list('/application')).map(({name}) => name), ['com.example.shop'])
})

test('a line of the log of a simulator reads like one of a phone', () => {
    const line = {
        eventType: 'logEvent', messageType: 'Error', eventMessage: 'No route', processID: 42, timestamp: '2026-12-23 23:57:24.357539+0300',
        processImagePath: '/Applications/Shop.app/Shop', senderImagePath: '/System/Library/Frameworks/CFNetwork'
    }
    const parse = changes => parseSimulatorLogLine(JSON.stringify({...line, ...changes}))
    assert.deepEqual(parse(), {
        date: Date.UTC(2026, 11, 23, 20, 57, 24, 357) / 1000, pid: 42, priority: 6, tag: 'Shop(CFNetwork)', message: 'No route'
    })
    assert.equal(parse({senderImagePath: line.processImagePath}).tag, 'Shop')
    assert.deepEqual(['Debug', 'Info', 'Default', 'Fault'].map(messageType => parse({messageType}).priority), [3, 4, 4, 7])
    assert.equal(parse({eventType: 'activityCreateEvent'}), null)
    assert.equal(parseSimulatorLogLine('Filtering the log data using "x"'), null)
})

test('the log of a simulator runs until it is stopped, and the page hears when it cannot start', async t => {
    const line = JSON.stringify({eventType: 'logEvent', eventMessage: 'Started', processImagePath: '/x/Shop'})
    const calls = await useFakeXcrun(t, `echo "$@" >> "$calls"\necho 'Filtering the log data'\necho '${line}'\necho '{"eventType": "logEv'\nexec sleep 30`)
    const router = new WireRouter()
    const sent = new EventEmitter()
    const push = {send: ([channel, data]) => sent.emit(String(channel), Envelope.fromBinary(data).message)}
    const group = Object.assign(new EventEmitter(), {get: async() => ({group: 'owner'})})
    await devicelog.invoke({serial: SERIAL, isSimulator: true}, push, router, new EventEmitter(), group)
    const ask = async type => {
        const answered = once(sent, 'tx')
        router.handler()('tx', wireutil.pack(type, {filters: []}))
        const [{value}] = await answered
        const {success, data} = TransactionDoneMessage.fromBinary(value)
        return [success, data]
    }

    const received = once(sent, 'owner')
    assert.deepEqual(await ask(LogcatStartMessage), [true, 'success'])
    const [{value}] = await received
    const {serial, tag, message} = DeviceLogcatEntryMessage.fromBinary(value)
    assert.deepEqual({serial, tag, message}, {serial: SERIAL, tag: 'Shop', message: 'Started'})
    assert.deepEqual(await calls(), [`simctl spawn ${SERIAL} log stream --style ndjson --level debug`])
    assert.deepEqual(await ask(LogcatStopMessage), [true, 'success'])

    process.env.PATH = '/nowhere'
    assert.deepEqual(await ask(LogcatStartMessage), [false, 'xcrun is not installed on the provider'])
})
