import assert from 'node:assert/strict'
import EventEmitter from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import {PassThrough} from 'node:stream'
import test from 'node:test'
import WDAService from '../lib/units/ios-device/plugins/wda/WDAService.js'
import {createRepeatFilter} from '../lib/units/ios-device/plugins/wda/repeat-filter.js'

const UDID = '00008110-000A1C2E3F45801E'

function createHarness(root, {launchResults = [], wdaPath = null, tv = false, statusUrl, buildError = '', bundleId} = {}) {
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
            proc.emit('close', null, 'SIGKILL')
        })
        const exit = (code, output) => setImmediate(() => {
            proc.exitCode = code
            proc.emit('exit', code, null)
            // What tells the reason comes after the exit now and then.
            setTimeout(() => {
                output?.()
                setImmediate(() => proc.emit('close', code, null))
            }, output ? 20 : 0)
        })
        if (args.includes('build-for-testing') && buildError) {
            calls.push({type: 'build', args})
            proc.stderr.end()
            exit(65, () => proc.stdout.end(`note: Building targets in dependency order\n${buildError}\n** TEST BUILD FAILED **\n`))
        }
        else if (args.includes('build-for-testing')) {
            calls.push({type: 'build', args})
            const products = path.join(args[args.indexOf('-derivedDataPath') + 1], 'Build', 'Products')
            const scheme = args[args.indexOf('-scheme') + 1]
            const platform = (tv ? 'appletv' : 'iphone') +
                (args.find(arg => arg.startsWith('platform=')).includes('Simulator') ? 'simulator' : 'os')
            const app = path.join(products, `Debug-${platform}`, `${scheme}-Runner.app`)
            fs.mkdirSync(app, {recursive: true})
            if (bundleId) {
                fs.writeFileSync(path.join(app, 'Info.plist'), `${bundleId}\n`)
            }
            fs.writeFileSync(path.join(products, `${scheme}_${platform}27.2-arm64.xctestrun`), 'plist')
            exit(0)
        }
        else {
            calls.push({type: 'launch', args, proc})
            const result = launchResults.shift() ?? 'ok'
            if (result === 'ok') {
                setImmediate(() => proc.stdout.write('ServerURLHere->http://127.0.0.1:8100<-ServerURLHere\n'))
            }
            else if (result !== 'silent') {
                exit(65, () => proc.stderr.write(`Testing failed:\n\t${result}\n** TEST EXECUTE FAILED **\n`))
            }
        }
        return proc
    }
    const execFile = async(command, args) => {
        calls.push({type: 'exec', command, args})
        return {stdout: args[0] === '-extract' ? fs.readFileSync(args.at(-1), 'utf8') : ''}
    }
    const service = (xcodeVersion = 'Xcode 27.2') => new WDAService(wdaPath, {
        spawn,
        execFile,
        lock: async() => {
            lockCalls += 1
            return async() => {}
        },
        derivedDataRoot: root,
        xcodeVersion,
        tv,
        statusUrl
    })
    // The mark of the last launch, which its WebDriverAgent repeats in /status
    const launchId = () => calls.filter(c => c.command === 'plutil' && c.args[1].endsWith('.UPGRADE_TIMESTAMP')).at(-1)?.args[3]
    return {calls, service, launchId, lockCalls: () => lockCalls}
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

test('names the WebDriverAgent app as it is signed', t => {
    const names = ['IOS_WDA_DEVELOPMENT_TEAM', 'IOS_WDA_BUNDLE_ID']
    const before = names.map(name => process.env[name])
    const set = values => names.forEach((name, i) => {
        if (values[i]) {
            process.env[name] = values[i]
        }
        else {
            delete process.env[name]
        }
    })
    t.after(() => set(before))
    const {service} = createHarness(tempRoot(t))
    const runner = (...values) => {
        set(values)
        return service().runnerBundleId
    }
    assert.equal(runner(), 'com.facebook.WebDriverAgentRunner.xctrunner')
    assert.equal(runner('ABCDE12345'), 'com.mercury.WebDriverAgentRunner.ABCDE12345.xctrunner')
    assert.equal(runner('ABCDE12345', 'com.example.wda'), 'com.example.wda.xctrunner')
    // Without a team nothing is signed, and the project keeps its own name.
    assert.equal(runner('', 'com.example.wda'), 'com.facebook.WebDriverAgentRunner.xctrunner')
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

test('the runner that is started has the name of the app that was built', async(t) => {
    const bundleId = 'com.mercury.WebDriverAgentRunner.BBBBBBBBBB.xctrunner'
    const {calls, service} = createHarness(tempRoot(t), {bundleId})
    const plutil = action => calls.filter(c => c.command === 'plutil' && c.args[0] === action).map(c => c.args)

    await service().start(UDID)
    await service().start(UDID)

    const [[,,, infoPlist], ...others] = plutil('-extract')
    assert.deepEqual(others, [])
    assert.ok(infoPlist.endsWith('Debug-iphoneos/WebDriverAgentRunner-Runner.app/Info.plist'))
    const [[, key,, name, xctestrun], ...more] = plutil('-replace')
    assert.deepEqual(more, [])
    assert.equal(key, 'WebDriverAgentRunner.TestHostBundleIdentifier')
    assert.equal(name, bundleId)
    // Named before the file counts as complete, for the device that starts from the cache right then
    assert.equal(fs.existsSync(xctestrun), false)
})

test('a start that fails says what somebody has to do, and when it is worth another try', async(t) => {
    const runner = 'com.mercury.WebDriverAgentRunner.AAAAAAAAAA.xctrunner'
    const failed = reason => 'WebDriverAgentRunner-Runner encountered an error (Failed to install or launch the test ' +
        `runner. (Underlying Error: The application failed to launch. ${reason}))`
    const failures = [
        ['locked', 15000, failed(`Unable to launch ${runner} because the device was not, or could not be, unlocked.`)],
        ['locked', 15000, 'Unlock Phone to Continue'],
        ['untrusted', 60000, failed(`Unable to launch ${runner} because it has an invalid code signature, inadequate ` +
            'entitlements or its profile has not been explicitly trusted by the user.')],
        ['start', 15000, failed(`The requested application ${runner} is not installed. Provide a valid bundle identifier.`)]
    ]
    for (const [problem, retryAfterMs, result] of failures) {
        const {calls, service} = createHarness(tempRoot(t), {launchResults: ['ok', result, result]})
        const wda = service()
        await wda.start(UDID)
        const error = await wda.start(UDID).then(() => null, reason => reason)
        assert.equal(error?.problem, problem, result)
        assert.equal(error.retryAfterMs, retryAfterMs)
        assert.equal(error.forUser, problem !== 'start')
        // Another build does not unlock a phone.
        assert.equal(calls.filter(c => c.type === 'build').length, problem === 'locked' ? 1 : 2)
    }
})

test('a failed build says what somebody has to do, and when it is worth another try', async(t) => {
    const project = '/runtime/WebDriverAgent/WebDriverAgent.xcodeproj'
    const target = '(in target \'WebDriverAgentRunner\' from project \'WebDriverAgent\')'
    const failures = {
        unregistered: [
            `${project}: error: Device "Phone" isn't registered in your developer account. The device must be registered in ` +
                `order to be included in a provisioning profile. ${target}`,
            `${project}: error: Provisioning profile "iOS Team Provisioning Profile: *" doesn't include the currently ` +
                `selected device "Phone" (identifier ${UDID}). ${target}`
        ],
        signing: [
            `${project}: error: Signing for "WebDriverAgentRunner" requires a development team. Select a development team in ` +
                `the Signing & Capabilities editor. ${target}`,
            `${project}: error: No profiles for 'com.mercury.WebDriverAgentRunner.AAAAAAAAAA.xctrunner' were found: Xcode ` +
                `couldn't find any iOS App Development provisioning profiles matching it. ${target}`
        ],
        developerMode: [
            `\t\t{ platform:iOS, arch:arm64, id:${UDID}, name:Phone, error:Developer Mode disabled To use Phone for ` +
                'development, enable Developer Mode in Settings > Privacy & Security. }'
        ],
        build: ['xcodebuild: error: Unable to find a device matching the provided destination specifier:']
    }
    for (const [problem, outputs] of Object.entries(failures)) {
        for (const buildError of outputs) {
            const {calls, service} = createHarness(tempRoot(t), {buildError})
            const error = await service().start(UDID).then(() => null, reason => reason)
            assert.equal(error?.problem, problem, buildError)
            assert.equal(error.forUser, true)
            assert.equal(error.retryAfterMs, problem === 'build' ? 15000 : 60000)
            assert.equal(calls.filter(c => c.type === 'build').length, 1)
        }
    }
})

test('a new device is registered with the signing team only on request, and a simulator never', async(t) => {
    const flag = '-allowProvisioningDeviceRegistration'
    const before = process.env.IOS_WDA_REGISTER_DEVICES
    t.after(() => before === undefined ? delete process.env.IOS_WDA_REGISTER_DEVICES : process.env.IOS_WDA_REGISTER_DEVICES = before)
    const registers = async(value, ...ports) => {
        process.env.IOS_WDA_REGISTER_DEVICES = value
        const {calls, service} = createHarness(tempRoot(t))
        await service().start(UDID, ...ports)
        return calls.find(c => c.type === 'build').args.includes(flag)
    }
    assert.equal(await registers(''), false)
    assert.equal(await registers('0'), false)
    assert.equal(await registers('1'), true)
    assert.equal(await registers('1', 8101, 9101), false)
})

test('a phone that lets the start wait may ask for its passcode, a simulator does not', async(t) => {
    const troubles = []
    const start = async(...ports) => {
        const wda = createHarness(tempRoot(t), {launchResults: ['silent']}).service()
        Object.assign(wda, {passcodeHintMs: 10, launchTimeoutMs: 60, onTrouble: ({problem}) => troubles.push(problem)})
        return wda.start(UDID, ...ports).then(() => null, error => error)
    }
    assert.equal((await start()).problem, 'passcode')
    assert.deepEqual(troubles, ['passcode'])
    assert.equal((await start(8101, 9101)).problem, undefined)
    assert.deepEqual(troubles, ['passcode'])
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

async function statusServer(t, answer) {
    const server = http.createServer((req, res) => {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({value: {ready: true, build: {upgradedAt: answer()}}}))
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => {
        server.close()
        server.closeAllConnections()
    })
    return `http://127.0.0.1:${server.address().port}/status`
}

const fast = (service, limits) => Object.assign(service, {statusIntervalMs: 5, ...limits})

test('an Apple TV gets the tvOS runner, which counts as started once it answers', async(t) => {
    let answers = 0
    // The runner of the launch before answers first.
    const statusUrl = await statusServer(t, () => ++answers < 3 ? 'earlier launch' : harness.launchId())
    const harness = createHarness(tempRoot(t), {tv: true, statusUrl})
    const {calls, service} = harness

    await fast(service()).start(UDID)

    assert.equal(answers, 3)
    const build = calls.find(c => c.type === 'build').args
    assert.equal(build[build.indexOf('-scheme') + 1], 'WebDriverAgentRunner_tvOS')
    assert.ok(build.includes(`platform=tvOS,id=${UDID}`))
    const plutil = calls.filter(c => c.command === 'plutil').map(c => c.args[1])
    assert.deepEqual(plutil, ['WebDriverAgentRunner_tvOS.EnvironmentVariables.UPGRADE_TIMESTAMP'])
})

test('a tvOS runner that answers is started even if xcodebuild does not say so', async(t) => {
    const statusUrl = await statusServer(t, () => harness.launchId())
    const harness = createHarness(tempRoot(t), {tv: true, statusUrl, launchResults: ['silent']})
    await fast(harness.service()).start('SIM-UDID', 8101, 9101)

    const build = harness.calls.find(c => c.type === 'build').args
    assert.ok(build.includes('platform=tvOS Simulator,id=SIM-UDID'))
    assert.deepEqual(harness.calls.filter(c => c.command === 'plutil').map(c => c.args[1].split('.').at(-1)),
        ['USE_PORT', 'MJPEG_SERVER_PORT', 'UPGRADE_TIMESTAMP'])
})

test('an unreachable Apple TV fails with the reason and without a useless rebuild', async(t) => {
    const root = tempRoot(t)
    let answer = () => harness.launchId()
    const statusUrl = await statusServer(t, () => answer())
    const harness = createHarness(root, {tv: true, statusUrl})
    await fast(harness.service()).start(UDID)

    answer = () => 'another TV'
    // Long enough for one answer, also while all the other tests are running.
    await assert.rejects(fast(harness.service(), {reachTimeoutMs: 1000}).start(UDID),
        /Another WebDriverAgent answers at the address/)

    const unreachable = createHarness(root, {tv: true, statusUrl: 'http://127.0.0.1:9/status'})
    await assert.rejects(fast(unreachable.service(), {reachTimeoutMs: 100}).start(UDID),
        /this Mac cannot reach it over the network/)

    assert.deepEqual([...harness.calls, ...unreachable.calls].filter(c => c.type !== 'exec').map(c => c.type),
        ['build', 'launch', 'launch', 'launch'])
    assert.ok([...harness.calls, ...unreachable.calls].filter(c => c.type === 'launch').slice(1)
        .every(c => c.proc.signalCode === 'SIGKILL'))
})
