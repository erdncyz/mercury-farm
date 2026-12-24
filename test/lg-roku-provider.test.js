import assert from 'node:assert/strict'
import {fork} from 'node:child_process'
import {mkdtemp, readdir, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {setTimeout as sleep} from 'node:timers/promises'
import {parseTvs, watchTvs} from '../lib/units/provider/tvs.js'
import {ResourcePool} from '../lib/util/ProcessManager.js'
import {Any} from '../lib/wire/google/protobuf/any.js'
import * as wire from '../lib/wire/wire.js'
import {startFakeLgTv} from './fakes/lg-tv.js'
import {startBench} from './fakes/mercury.js'
import {freePort} from './fakes/ports.js'
import {startFakeRoku} from './fakes/roku.js'

const until = async(check, what = String(check)) => {
    for (let tries = 0; !await check(); tries++) {
        assert.ok(tries < 300, `Never happened: ${what}`)
        await sleep(20)
    }
}

test('reads the addresses and secrets of the settings', () => {
    assert.deepEqual(parseTvs({webos: ' 192.168.1.60=A1B2C3, tv-2.local ,', roku: '192.168.1.70=p=a ss,[fe80::1]=x'}), {
        tvs: [
            {kind: 'webos', host: '192.168.1.60', secret: 'A1B2C3'},
            {kind: 'webos', host: 'tv-2.local', secret: ''},
            {kind: 'roku', host: '192.168.1.70', secret: 'p=a ss'},
            {kind: 'roku', host: '[fe80::1]', secret: 'x'}
        ],
        invalid: []
    })
    assert.deepEqual(parseTvs({}), {tvs: [], invalid: []})
    // The secret of a wrong entry must not reach the log.
    assert.deepEqual(parseTvs({webos: '192.168.1.60:3001=A1B2C3,-oProxyCommand=x,=secret,a b=secret', roku: '1.1.1.1,1.1.1.1=again'}), {
        tvs: [{kind: 'roku', host: '1.1.1.1', secret: ''}],
        invalid: ['192.168.1.60:3001', '-oProxyCommand', '', 'a b']
    })
})

/** The provider's part alone, with a stand-in for the farm and for the workers. */
const startWatch = async({kind, fake, secret = '', timing, register = true, ports = [1, 2, 3, 4], hosts = ['127.0.0.1'], blockStore = false}) => {
    const folder = await mkdtemp(join(tmpdir(), 'tv-provider-'))
    const script = join(folder, 'worker.cjs')
    await writeFile(script, `
        process.send(process.env.MODE === 'broken' ? 'hello' : 'ready')
        process.on('SIGTERM', () => process.exit(0))
        if (process.env.MODE === 'broken') process.exit(3)
        setInterval(() => {}, 1000)
    `)
    if (blockStore) {
        await writeFile(join(folder, 'keys'), '')
    }
    const messages = []
    const lines = []
    const workers = []
    const types = Object.values(wire).filter(type => type?.typeName)
    const pool = new ResourcePool(ports)
    const watch = {
        folder, messages, lines, workers, pool, mode: 'fine',
        statuses: () => messages.filter(({type}) => type === wire.DeviceIntroductionMessage || type === wire.DeviceStatusMessage ||
            type === wire.DeviceAbsentMessage).map(({type, body}) => type === wire.DeviceAbsentMessage ? 'gone' : wire.DeviceStatus[body.status]),
        count: type => messages.filter(item => item.type === type).length
    }
    const write = level => (format, ...values) => lines.push(`${level} ${format.replace(/%s/g, () => values.shift())}`)
    const tvs = watchTvs({
        tvs: hosts.map(host => ({kind, host, secret})),
        dataDir: join(folder, 'keys'),
        name: 'bench',
        solo: 'solo channel',
        push: {
            send: ([, data]) => {
                const {message} = wire.Envelope.fromBinary(data)
                const type = types.find(({typeName}) => Any.typeNameToUrl(typeName) === message.typeUrl)
                const body = Any.unpack(message, type)
                messages.push({type, body})
                if (type === wire.DeviceIntroductionMessage && register) {
                    setImmediate(() => tvs.onRegistered(body.serial))
                }
            }
        },
        portPool: pool,
        fork: options => {
            const child = fork(script, {env: {...process.env, MODE: watch.mode}})
            workers.push({...options, child})
            return child
        },
        killTimeout: 1000,
        log: {info: write('info'), warn: write('warn'), error: write('error')},
        ports: fake.ports,
        timing: {checkMs: 60, registerMs: 500, startMs: 2000, heartbeatMs: 40, askAgainMs: 150, ...timing}
    })
    return Object.assign(watch, {
        stop: async() => {
            await tvs.stop()
            await rm(folder, {recursive: true, force: true})
        }
    })
}

const withWatch = (startFake, options, run) => async() => {
    const fake = await startFake()
    const watch = await startWatch({fake, ...options})
    try {
        await run({fake, watch})
    }
    finally {
        await watch.stop()
        await fake.stop()
    }
}

test('a Roku is found, taken in, and gone when it is switched off', withWatch(() => startFakeRoku(), {kind: 'roku', secret: 'pw'}, async({fake, watch}) => {
    await until(() => watch.statuses().includes('ONLINE'))
    assert.deepEqual(watch.statuses(), ['PREPARING', 'ONLINE'])
    const introduction = watch.messages[0].body
    assert.deepEqual([introduction.serial, introduction.deviceType, introduction.provider.channel, introduction.provider.name],
        ['X004000AAAAA', 'Roku', 'solo channel', 'bench'])
    assert.equal(watch.messages.find(({type}) => type === wire.DeviceIdentityMessage).body.platform, 'Roku')
    const [{child, ...settings}] = watch.workers
    assert.deepEqual(settings, {
        kind: 'roku', host: '127.0.0.1', secret: 'pw', serial: 'X004000AAAAA', screenPort: 1, dataDir: join(watch.folder, 'keys')
    })
    await sleep(200)
    assert.equal(watch.workers.length, 1, 'one worker for one TV')

    const {control} = fake.ports
    await fake.stop()
    await until(() => watch.statuses().at(-1) === 'gone')
    await until(() => child.exitCode === 0)
    assert.equal(watch.pool.availableCount, 4)
    await until(() => watch.lines.some(line => /does not answer/.test(line)))
    await sleep(200)
    assert.equal(watch.lines.filter(line => /does not answer/.test(line)).length, 1, 'told once')
    assert.ok(!watch.lines.join('\n').includes('pw'))

    const back = await startFakeRoku({port: control})
    try {
        await until(() => watch.statuses().at(-1) === 'ONLINE')
    }
    finally {
        await back.stop()
    }
}))

test('an LG TV is asked for permission first', withWatch(() => startFakeLgTv({uuid: 'lg-1', answer: 'ignore'}), {kind: 'webos'}, async({fake, watch}) => {
    // Its card waits in the list, and stays there although no worker sends its heartbeat.
    await until(() => watch.count(wire.DeviceHeartbeatMessage) > 2)
    assert.deepEqual(watch.statuses(), ['UNAUTHORIZED'])
    assert.equal(watch.messages.find(({type}) => type === wire.DeviceIdentityMessage).body.model, 'OLED55C9PLA')
    assert.ok(watch.lines.some(line => /Accept it with the remote/.test(line)))
    assert.equal(fake.prompts, 1)

    // The TV drops the connection, for example because it is switched off meanwhile.
    fake.answer = 'accept'
    fake.disconnect()
    await until(() => watch.statuses().at(-1) === 'ONLINE')
    assert.deepEqual(watch.statuses(), ['UNAUTHORIZED', 'PREPARING', 'ONLINE'])
    assert.deepEqual(await readdir(join(watch.folder, 'keys')), ['lg-1.json'])
    const beats = watch.count(wire.DeviceHeartbeatMessage)
    await sleep(150)
    assert.equal(watch.count(wire.DeviceHeartbeatMessage), beats, 'the worker sends them from now on')

    // The worker ends, and the TV has forgotten Mercury.
    fake.keys.clear()
    watch.workers[0].child.kill('SIGKILL')
    await until(() => watch.workers.length === 2 && watch.statuses().at(-1) === 'ONLINE')
    assert.deepEqual(watch.statuses().slice(3), ['gone', 'UNAUTHORIZED', 'PREPARING', 'ONLINE'])
    assert.equal(watch.count(wire.DeviceLogMessage), 1)
}))

test('an LG TV that refused Mercury is left alone until it was off', withWatch(() => startFakeLgTv({uuid: 'lg-2', answer: 'refuse'}), {kind: 'webos'}, async({fake, watch}) => {
    await until(() => watch.statuses().at(-1) === 'gone')
    await sleep(300)
    assert.equal(fake.prompts, 1)
    assert.deepEqual(watch.statuses(), ['UNAUTHORIZED', 'gone'])
    assert.ok(watch.lines.some(line => /refused.*switch the TV off and on/.test(line)))

    const {secure} = fake.ports
    await fake.stop()
    await until(() => watch.lines.some(line => /does not answer/.test(line)))
    const back = await startFakeLgTv({uuid: 'lg-2', port: secure})
    try {
        await until(() => watch.statuses().at(-1) === 'ONLINE')
    }
    finally {
        await back.stop()
    }
}))

test('nobody is asked when the answer could not be kept', withWatch(() => startFakeLgTv(), {kind: 'webos', blockStore: true}, async({fake, watch}) => {
    await until(() => watch.lines.some(line => /cannot keep the keys/.test(line)))
    await sleep(200)
    assert.equal(fake.prompts, 0)
    assert.deepEqual(watch.statuses(), [])
}))

test('a worker that does not start is tried again', withWatch(() => startFakeRoku(), {kind: 'roku'}, async({watch}) => {
    watch.mode = 'broken'
    await until(() => watch.workers.length >= 2)
    assert.ok(!watch.statuses().includes('ONLINE'))
    watch.mode = 'fine'
    await until(() => watch.statuses().at(-1) === 'ONLINE')
    assert.equal(watch.pool.availableCount, 2)
}))

test('a TV that the farm does not take in gives its ports back', withWatch(() => startFakeRoku(), {
    kind: 'roku', register: false, timing: {registerMs: 80}
}, async({watch}) => {
    await until(() => watch.lines.some(line => /did not register/.test(line)))
    await until(() => watch.statuses().includes('gone'))
    assert.equal(watch.workers.length, 0)
}))

test('one TV under two addresses gets one worker', withWatch(() => startFakeRoku(), {
    kind: 'roku', hosts: ['127.0.0.1', 'localhost']
}, async({watch}) => {
    await until(() => watch.lines.some(line => /in use at another address/.test(line)))
    await until(() => watch.statuses().at(-1) === 'ONLINE')
    await sleep(200)
    assert.equal(watch.workers.length, 1)
}))

test('without a free port the TV is not shown', withWatch(() => startFakeRoku(), {kind: 'roku', ports: [1]}, async({watch}) => {
    await until(() => watch.lines.some(line => /no free port/.test(line)))
    assert.ok(!watch.statuses().includes('PREPARING'))
}))

test('the provider brings both kinds into the farm and says goodbye', async() => {
    const lg = await startFakeLgTv({uuid: 'lg-real'})
    const roku = await startFakeRoku()
    const dataDir = await mkdtemp(join(tmpdir(), 'tv-provider-real-'))
    // Another range for every run, so that two of them can go on side by side.
    const minPort = 20_000 + process.pid % 1000 * 12
    const maxPort = minPort + 11
    const bench = await startBench({
        command: [
            'provider', '--name', 'bench', '--min-port', String(minPort), '--max-port', String(maxPort), '--public-ip', '127.0.0.1',
            '--adb-port', String(await freePort()), '--screen-ws-url-pattern', 'wss://farm/d/bench/<%= publicPort %>/',
            '--heartbeat-interval', '500', '--tv-data-dir', dataDir
        ],
        env: {
            SECRET: 'farm secret', MERCURY_LG_TVS: '127.0.0.1=A1B2C3', MERCURY_ROKUS: 'localhost=roku-password, not:valid=hidden',
            MERCURY_TV_PORTS: JSON.stringify({...roku.ports, ...lg.ports, log: roku.ports.log})
        }
    })
    bench.onMessage = ({type, body}) => {
        if (type === wire.DeviceIntroductionMessage) {
            bench.send(body.provider.channel, wire.DeviceRegisteredMessage, {serial: body.serial})
        }
    }
    try {
        for (const serial of ['lg-real', roku.serial]) {
            await bench.next(wire.DeviceStatusMessage, body => body.serial === serial && body.status === wire.DeviceStatus.ONLINE)
            const ready = await bench.next(wire.DeviceReadyMessage, body => body.serial === serial)
            await bench.send(ready.channel, wire.ProbeMessage)
            const identity = await bench.next(wire.DeviceIdentityMessage, body => body.serial === serial && body.display.url)
            const [, port] = /^wss:\/\/farm\/d\/bench\/(\d+)\/$/.exec(identity.display.url) || []
            assert.ok(port >= minPort && port <= maxPort, identity.display.url)
        }
        assert.match(bench.log(), /Ignoring TV "not:valid"/)
        for (const secret of ['A1B2C3', 'roku-password', 'hidden', 'farm secret']) {
            assert.ok(!bench.log().includes(secret), `the log shows "${secret}"`)
        }

        const goodbyes = ['lg-real', roku.serial].map(serial => bench.next(wire.DeviceAbsentMessage, body => body.serial === serial))
        process.kill(bench.pid, 'SIGTERM')
        await Promise.all(goodbyes)
        await bench.ended
    }
    finally {
        await bench.stop()
        await lg.stop()
        await roku.stop()
        await rm(dataDir, {recursive: true, force: true})
    }
})
