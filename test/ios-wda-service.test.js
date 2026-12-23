import assert from 'node:assert/strict'
import EventEmitter from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {PassThrough} from 'node:stream'
import test from 'node:test'
import WDAService from '../lib/units/ios-device/plugins/wda/WDAService.js'
import {createRepeatFilter} from '../lib/units/ios-device/plugins/wda/repeat-filter.js'

const UDID = '00008110-000A1C2E3F45801E'

function createHarness(root, {launchResults = [], wdaPath = null} = {}) {
    const calls = []
    let lockCalls = 0
    const spawn = (command, args) => {
        const proc = new EventEmitter()
        proc.stdout = new PassThrough()
        proc.stderr = new PassThrough()
        proc.exitCode = null
        proc.signalCode = null
        proc.kill = () => setImmediate(() => {
            proc.signalCode = 'SIGKILL'
            proc.emit('exit', null, 'SIGKILL')
        })
        const exit = code => setImmediate(() => {
            proc.exitCode = code
            proc.emit('exit', code, null)
        })
        if (args.includes('build-for-testing')) {
            calls.push({type: 'build', args})
            const products = path.join(args[args.indexOf('-derivedDataPath') + 1], 'Build', 'Products')
            const platform = args.find(arg => arg.startsWith('platform=')).includes('Simulator') ?
                'iphonesimulator' :
                'iphoneos'
            fs.mkdirSync(path.join(products, `Debug-${platform}`, 'WebDriverAgentRunner-Runner.app'), {recursive: true})
            fs.writeFileSync(path.join(products, `WebDriverAgentRunner_${platform}27.2-arm64.xctestrun`), 'plist')
            exit(0)
        }
        else {
            calls.push({type: 'launch', args, proc})
            if ((launchResults.shift() ?? 'ok') === 'ok') {
                setImmediate(() => proc.stdout.write('ServerURLHere->http://127.0.0.1:8100<-ServerURLHere\n'))
            }
            else {
                exit(65)
            }
        }
        return proc
    }
    const execFile = async(command, args) => {
        calls.push({type: 'exec', command, args})
        return {stdout: ''}
    }
    const service = (xcodeVersion = 'Xcode 27.2') => new WDAService(wdaPath, {
        spawn,
        execFile,
        lock: async() => {
            lockCalls += 1
            return async() => {}
        },
        derivedDataRoot: root,
        xcodeVersion
    })
    return {calls, service, lockCalls: () => lockCalls}
}

const tempRoot = t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mercury-wda-test-'))
    t.after(() => fs.rmSync(root, {recursive: true, force: true}))
    return root
}

test('WDA is built once and later starts reuse the cached build', async(t) => {
    const root = tempRoot(t)
    const {calls, service} = createHarness(root)

    await service().start(UDID)
    await service().start(UDID)

    assert.equal(calls.filter(c => c.type === 'build').length, 1)
    const launches = calls.filter(c => c.type === 'launch')
    assert.equal(launches.length, 2)
    assert.equal(launches[0].args[0], 'test-without-building')
    assert.deepEqual(launches[0].args.slice(-2), ['-collect-test-diagnostics', 'never'])
    const xctestrun = launches[1].args[launches[1].args.indexOf('-xctestrun') + 1]
    assert.ok(fs.existsSync(xctestrun))
})

test('a cached WDA build starts without waiting for the build lock', async(t) => {
    const root = tempRoot(t)
    const {service, lockCalls} = createHarness(root)

    await service().start(UDID)
    assert.equal(lockCalls(), 1)
    await service().start(UDID)
    assert.equal(lockCalls(), 1)
})

test('re-stamping the WDA project keeps the cache, editing it rebuilds', async(t) => {
    const root = tempRoot(t)
    const wdaPath = tempRoot(t)
    const pbxproj = path.join(wdaPath, 'WebDriverAgent.xcodeproj', 'project.pbxproj')
    fs.mkdirSync(path.dirname(pbxproj), {recursive: true})
    fs.writeFileSync(pbxproj, 'DEVELOPMENT_TEAM = "";')
    const {calls, service} = createHarness(root, {wdaPath})

    await service().start(UDID)
    fs.utimesSync(pbxproj, new Date(), new Date(Date.now() + 60000))
    await service().start(UDID)
    assert.equal(calls.filter(c => c.type === 'build').length, 1)

    fs.writeFileSync(pbxproj, 'DEVELOPMENT_TEAM = ABCDE12345;')
    await service().start(UDID)
    assert.equal(calls.filter(c => c.type === 'build').length, 2)
})

test('applying the Mercury screen patch invalidates the cached WDA build once', async(t) => {
    const wdaPath = tempRoot(t)
    const {calls, service} = createHarness(tempRoot(t), {wdaPath})
    await service().start(UDID)
    fs.writeFileSync(path.join(wdaPath, '.mercury-screen-patch'), 'patch-digest')
    await service().start(UDID)
    await service().start(UDID)
    assert.equal(calls.filter(c => c.type === 'build').length, 2)
})

test('a changed Xcode version invalidates the cached WDA build', async(t) => {
    const root = tempRoot(t)
    const {calls, service} = createHarness(root)

    await service('Xcode 27.2').start(UDID)
    await service('Xcode 27.3').start(UDID)

    assert.equal(calls.filter(c => c.type === 'build').length, 2)
})

test('a cached WDA build that fails to launch is rebuilt once', async(t) => {
    const root = tempRoot(t)
    const {calls, service} = createHarness(root, {launchResults: ['ok', 'fail', 'ok']})

    await service().start(UDID)
    await service().start(UDID)

    assert.deepEqual(calls.filter(c => c.type !== 'exec').map(c => c.type), ['build', 'launch', 'launch', 'build', 'launch'])
})

test('a fresh WDA build that fails to launch is not rebuilt again', async(t) => {
    const root = tempRoot(t)
    const {calls, service} = createHarness(root, {launchResults: ['fail']})

    await assert.rejects(service().start(UDID), /exited before its server started/)
    assert.equal(calls.filter(c => c.type === 'build').length, 1)
})

test('simulator ports are written into the per-device xctestrun', async(t) => {
    const root = tempRoot(t)
    const {calls, service} = createHarness(root)

    await service().start('SIM-UDID', 8101, 9101)

    const build = calls.find(c => c.type === 'build')
    assert.ok(build.args.includes('platform=iOS Simulator,id=SIM-UDID'))
    const plutil = calls.filter(c => c.type === 'exec' && c.command === 'plutil').map(c => c.args.slice(0, 4))
    assert.deepEqual(plutil, [
        ['-replace', 'WebDriverAgentRunner.EnvironmentVariables.USE_PORT', '-string', '8101'],
        ['-replace', 'WebDriverAgentRunner.EnvironmentVariables.MJPEG_SERVER_PORT', '-string', '9101']
    ])
})

async function filterLines(chunks, times) {
    let index = 0
    const filter = createRepeatFilter({windowMs: 60000, now: () => times[Math.min(index++, times.length - 1)]})
    const output = []
    filter.on('data', data => output.push(data.toString()))
    for (const chunk of chunks) {
        filter.write(chunk)
    }
    filter.end()
    await new Promise(resolve => filter.on('end', resolve))
    return output.join('').split('\n').filter(Boolean)
}

const spam = (time, thread) =>
    `2026-12-07 09:26:58.${time}+0300 WebDriverAgentRunner-Runner[4122:${thread}] [] CVPixelBufferCreate returned err -6680.\n`

test('reports a WDA that exits on its own but not one stopped on purpose', async(t) => {
    const root = tempRoot(t)
    const {calls, service} = createHarness(root)
    const wda = service()
    const exits = []
    wda.onUnexpectedExit = (udid, exit) => exits.push({udid, ...exit})
    const lastLaunch = () => calls.filter(c => c.type === 'launch').at(-1).proc

    await wda.start(UDID)
    const crashed = lastLaunch()
    crashed.exitCode = 65
    crashed.emit('exit', 65, null)
    await new Promise(r => setImmediate(r))

    assert.equal(exits.length, 1)
    assert.equal(exits[0].udid, UDID)
    assert.equal(exits[0].code, 65)
    assert.ok(exits[0].uptimeMs >= 0)

    await wda.start(UDID)
    await wda.restart(UDID)
    await wda.cleanup(UDID)
    await new Promise(r => setImmediate(r))

    assert.equal(exits.length, 1)
})

test('repeated WebDriverAgent lines are counted instead of written', async() => {
    const lines = await filterLines([
        spam('100000', 1),
        spam('150000', 2),
        'ServerURLHere->http://127.0.0.1:8100<-ServerURLHere\n',
        spam('200000', 3) + spam('250000', 4),
        spam('300000', 5)
    ], [0, 50, 100, 150, 200, 61000])

    assert.deepEqual(lines, [
        spam('100000', 1).trim(),
        'ServerURLHere->http://127.0.0.1:8100<-ServerURLHere',
        '(the next message repeated 3 times in the last 60 s)',
        spam('300000', 5).trim()
    ])
})

test('a WebDriverAgent line split across output chunks is written whole', async() => {
    const lines = await filterLines(['Running te', 'sts...\nServerURL', 'Here->x<-ServerURLHere\n'], [0, 1])

    assert.deepEqual(lines, ['Running tests...', 'ServerURLHere->x<-ServerURLHere'])
})

test('restarts requested together after a crash share one WDA run', async(t) => {
    const {calls, service} = createHarness(tempRoot(t))
    const wda = service()
    await wda.start(UDID)
    calls.length = 0

    // The exit handler and a session request that hung up both ask for WDA back.
    const first = wda.restart(UDID)
    await new Promise(resolve => setImmediate(resolve))
    await Promise.all([first, wda.restart(UDID)])
    assert.deepEqual(calls.filter(c => c.type !== 'exec').map(c => c.type), ['launch'])

    await wda.restart(UDID)
    assert.equal(calls.filter(c => c.type === 'launch').length, 2)
})

test('a failed WDA restart does not block the next one', async(t) => {
    const {service} = createHarness(tempRoot(t), {launchResults: ['ok', 'fail', 'fail', 'ok']})
    const wda = service()
    await wda.start(UDID)
    await assert.rejects(wda.restart(UDID), /exited before its server started/)
    await wda.restart(UDID)
})
