import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import http from 'node:http'
import {cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import net from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

const TV = '00008110-000A1111000022EE'
const OLD_TV = 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00'

// Stands in for appium-ios-remotexpc. What is paired and on the network comes
// from files, so that a test can change it; what is called goes to another one.
const LIBRARY = `
    import {appendFileSync, readFileSync} from 'node:fs'
    const dir = process.env.FAKE_DIR
    const read = name => JSON.parse(readFileSync(dir + '/' + name + '.json', 'utf8'))
    const call = line => appendFileSync(dir + '/calls', line + '\\n')
    export class AppleTVTunnelService {
        storage = {
            getAvailableDeviceIds: async() => Object.keys(read('records')),
            load: async id => read('records')[id]
        }
        async discoverDevices() {
            call('discover DEVELOPER_DIR=' + process.env.DEVELOPER_DIR)
            const devices = read('devices')
            if (!devices.length) {
                throw new Error('No devices found via discovery backend')
            }
            return devices
        }
        async startTunnel(record, identifier, {devices}) {
            const device = devices.find(({matches}) => matches === record)
            if (!device) {
                throw new Error('No discovered device matched a pair record by authTag (1 device discovered)')
            }
            call('start ' + record)
            if (device.refuses) {
                throw new Error('Failed to establish tunnel with any pair record.')
            }
            return {tcpSocket: {destroy() {}}, psk: 'psk of ' + record, device: {...device, identifier: 'x'}}
        }
        disconnect() {
            call('disconnect')
        }
    }
    export const TunnelManager = {
        async getTunnelPsk(socket, {psk}, {onDead}) {
            call('tunnel ' + psk)
            process.once('SIGUSR2', () => onDead('forwarder exited'))
            return {Address: '127.0.0.1', RsdPort: read('port'), closer: async() => call('close')}
        }
    }
    export const discoverServices = async() => [{serviceName: 'com.apple.coredevice.displayservice', port: '5000'}]
    export const servicesToCatalog = services => Object.fromEntries(services.map(s => [s.serviceName, {port: s.port}]))
    export class UserInputService {}
    export class AppleTVPairingService {
        async discoverDevices() {
            return read('pairing')
        }
        async discoverAndPair(name, {devices}) {
            call('pair ' + name)
            return devices[0].refuses ? {success: false, error: new Error('Wrong PIN')} : {success: true, deviceId: devices[0].udid}
        }
    }
`

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address().port)))

// The registry of tunnel-creation.mjs, as far as the script uses it.
async function fakeRegistry(t) {
    const tunnels = {}
    const server = http.createServer(async(req, res) => {
        const udid = req.url.split('/')[3]
        if (req.method === 'PUT') {
            let body = ''
            for await (const chunk of req) {
                body += chunk
            }
            tunnels[udid] = JSON.parse(body)
        }
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({tunnels}))
    })
    const port = await listen(server)
    t.after(() => server.close())
    return {tunnels, url: `http://127.0.0.1:${port}/remotexpc/tunnels`}
}

async function setUp(t, {records, devices, pairing = []}) {
    const dir = await mkdtemp(join(tmpdir(), 'mercury-tv-tunnel-'))
    const library = join(dir, 'node_modules/appium-ios-remotexpc')
    await mkdir(join(library, 'scripts'), {recursive: true})
    await writeFile(join(library, 'package.json'), '{"type": "module", "exports": "./index.js"}')
    await writeFile(join(library, 'index.js'), LIBRARY)
    await writeFile(join(library, 'scripts/tunnel-creation.mjs'), `
        import {appendFileSync} from 'node:fs'
        appendFileSync(process.env.FAKE_DIR + '/calls', 'tunnel-creation\\n')
        setInterval(() => {}, 1000)
    `)
    const script = join(dir, 'mercury-appletv-tunnel.mjs')
    await cp(fileURLToPath(new URL('../scripts/ios-tunnel-appletv.mjs', import.meta.url)), script)
    await cp(fileURLToPath(new URL('../scripts/ios-tunnel-daemon.mjs', import.meta.url)), join(dir, 'daemon.mjs'))

    // Where the tunnel leads: the TV answers as long as this server runs.
    const tv = net.createServer(socket => socket.destroy())
    const write = (name, value) => writeFile(join(dir, `${name}.json`), JSON.stringify(value))
    await write('port', await listen(tv))
    await write('records', records)
    await write('devices', devices)
    await write('pairing', pairing)
    t.after(async() => {
        tv.close()
        await rm(dir, {recursive: true, force: true})
    })

    const registry = await fakeRegistry(t)
    const env = {
        ...process.env, FAKE_DIR: dir, MERCURY_TUNNEL_REGISTRY_URL: registry.url, MERCURY_APPLETV_CHECK_INTERVAL_MS: '100'
    }
    return {
        dir, env, registry, script, tv, write,
        calls: async() => (await readFile(join(dir, 'calls'), 'utf8').catch(() => '')).split('\n').filter(Boolean)
    }
}

function start(t, file, {args = [], env, ipc = true}) {
    const child = spawn(process.execPath, [file, ...args], {env, stdio: ['ignore', 'pipe', 'pipe', ...(ipc ? ['ipc'] : [])]})
    const run = {child, output: '', messages: [], exited: new Promise(resolve => child.once('exit', resolve))}
    child.on('message', message => run.messages.push(message))
    for (const stream of [child.stdout, child.stderr]) {
        stream.on('data', data => {
            run.output += data
        })
    }
    t.after(() => child.kill('SIGKILL'))
    return run
}

async function until(check, what) {
    for (let i = 0; i < 160; i++) {
        if (await check()) {
            return
        }
        await new Promise(resolve => setTimeout(resolve, 50))
    }
    assert.fail(`timed out: ${what}`)
}

const record = udid => ({remotePairingUdid: udid.toUpperCase()})
const isOpen = entry => Boolean(entry?.services['com.apple.coredevice.displayservice'])

test('opens and publishes a tunnel to every paired Apple TV on the network', async(t) => {
    const {env, registry, script, calls} = await setUp(t, {
        // The library lists a record once by its name and once by its file name.
        records: {[TV]: record(TV), [TV.toLowerCase()]: record(TV), [OLD_TV]: record(OLD_TV)},
        devices: [{name: 'Living Room', matches: TV.toLowerCase()}, {name: 'Lab', matches: OLD_TV}, {name: 'Some iPhone'}]
    })
    const before = Date.now()
    const {child, messages, exited} = start(t, script, {env})
    await until(() => isOpen(registry.tunnels[TV]) && isOpen(registry.tunnels[OLD_TV]), 'two tunnels')

    // Older UDIDs are lower case in devicectl, which is where a device's serial comes from.
    assert.deepEqual(messages, [{appleTvs: [TV, OLD_TV]}])
    const entry = registry.tunnels[TV]
    assert.equal(entry.udid, TV)
    assert.equal(entry.address, '127.0.0.1')
    assert.equal(entry.connectionType, 'WiFi')
    assert.ok(entry.createdAt >= before)
    assert.equal((await calls()).filter(line => line.startsWith('tunnel ')).length, 2)

    // A restarted registry is empty; the open tunnel is published again as it is.
    delete registry.tunnels[TV]
    await until(() => isOpen(registry.tunnels[TV]), 'published again')
    assert.equal(registry.tunnels[TV].createdAt, entry.createdAt)

    child.kill('SIGTERM')
    assert.equal(await exited, 0)
    assert.equal((await calls()).filter(line => line === 'close').length, 2)
    assert.equal((await calls()).filter(line => line.startsWith('discover')).length, 1)
})

test('does nothing while no Apple TV is paired and starts once one is', async(t) => {
    const {env, registry, script, calls, write} = await setUp(t, {records: {}, devices: [{name: 'Lab', matches: TV}]})
    const {messages} = start(t, script, {env})
    await new Promise(resolve => setTimeout(resolve, 700))
    assert.deepEqual(await calls(), [])
    assert.deepEqual(messages, [])

    await write('records', {[TV]: record(TV)})
    await until(() => isOpen(registry.tunnels[TV]), 'tunnel after pairing')
    assert.deepEqual(messages, [{appleTvs: [TV]}])
})

test('replaces a tunnel whose forwarder died, whose TV went silent or that a worker reports', async(t) => {
    const {env, registry, script, tv, calls, write} = await setUp(t, {
        records: {[TV]: record(TV)}, devices: [{name: 'Lab', matches: TV}]
    })
    const run = start(t, script, {env})
    const replaced = async(action, what) => {
        const old = registry.tunnels[TV].createdAt
        await action()
        await until(() => isOpen(registry.tunnels[TV]) && registry.tunnels[TV].createdAt > old, what)
    }
    await until(() => isOpen(registry.tunnels[TV]), 'first tunnel')

    await replaced(() => run.child.kill('SIGUSR2'), 'new tunnel after the forwarder died')
    await replaced(() => run.child.send({restart: TV}), 'new tunnel on request')

    // Asleep or without power: no answer, and nowhere to be found.
    await write('devices', [])
    await new Promise(resolve => tv.close(resolve))
    await until(() => !isOpen(registry.tunnels[TV]), 'entry without services')
    await until(() => run.output.includes('not found on the network'), 'explanation')
    assert.equal(run.output.match(/not found on the network/g).length, 1)

    const {port} = await new Promise(resolve => {
        const server = net.createServer(socket => socket.destroy()).listen(0, '127.0.0.1', () => resolve(server.address()))
        t.after(() => server.close())
    })
    await write('port', port)
    await write('devices', [{name: 'Lab', matches: TV}])
    await until(() => isOpen(registry.tunnels[TV]), 'tunnel to the TV that came back')
    assert.equal((await calls()).filter(line => line.startsWith('start ')).length, 4)
})

test('a TV that refuses the tunnel is not asked again at once, unless a worker needs it', async(t) => {
    const {env, script, calls} = await setUp(t, {
        records: {[TV]: record(TV)}, devices: [{name: 'Lab', matches: TV, refuses: true}]
    })
    const run = start(t, script, {env})
    const starts = async() => (await calls()).filter(line => line.startsWith('start ')).length
    await until(async() => await starts() === 1, 'first attempt')
    await new Promise(resolve => setTimeout(resolve, 700))
    assert.equal(await starts(), 1)
    // Every attempt pauses macOS' device daemon, which this lets go on.
    assert.equal((await calls()).at(-1), 'disconnect')
    assert.match(run.output, /no tunnel: Failed to establish tunnel/)

    run.child.send({restart: TV})
    await until(async() => await starts() === 2, 'attempt on request')
})

test('the daemon recreates the tunnel of an Apple TV without touching the others', async(t) => {
    const {dir, env, registry, calls} = await setUp(t, {
        records: {[TV]: record(TV)}, devices: [{name: 'Lab', matches: TV}]
    })
    const port = 42700 + Math.floor(Math.random() * 90)
    const {child, exited} = start(t, join(dir, 'daemon.mjs'), {env: {...env, MERCURY_TUNNEL_CONTROL_PORT: String(port)}, ipc: false})
    const restart = async udid => {
        const response = await fetch(`http://127.0.0.1:${port}/restart`, {method: 'POST', body: JSON.stringify({udid})})
        return {status: response.status, ...await response.json()}
    }
    const count = async line => (await calls()).filter(call => call === line).length
    await until(() => isOpen(registry.tunnels[TV]), 'tunnel')

    const {status, restartedAt} = await restart(TV)
    assert.equal(status, 202)
    await until(() => isOpen(registry.tunnels[TV]) && registry.tunnels[TV].createdAt >= restartedAt, 'new tunnel')
    assert.deepEqual(await restart(TV), {status: 429, restartedAt})
    assert.equal(await count('tunnel-creation'), 1)

    // An iPhone has a cooldown of its own, and its restart leaves the TV alone.
    const {createdAt} = registry.tunnels[TV]
    assert.equal((await restart('00008150-000A000000000001')).status, 202)
    await until(async() => await count('tunnel-creation') === 2, 'USB tunnels again')
    assert.equal(registry.tunnels[TV].createdAt, createdAt)

    // As root, devicectl could leave files in the user's home that only root can change.
    assert.ok((await calls()).filter(line => line.startsWith('discover')).every(line => line.endsWith('=/var/empty')))

    child.kill('SIGTERM')
    assert.equal(await exited, 0)
    assert.equal((await calls()).at(-1), 'close')
})

test('pairing waits until the tunnel is open and explains what is missing', async(t) => {
    const {env, registry, script, calls, write} = await setUp(t, {records: {}, devices: []})
    const pair = async(...args) => {
        const run = start(t, script, {args: ['pair', ...args], env, ipc: false})
        return {code: await run.exited, output: run.output}
    }

    const nothing = await pair()
    assert.equal(nothing.code, 1)
    assert.match(nothing.output, /Remote App and Devices/)

    await write('pairing', [{udid: TV, refuses: true}])
    const refused = await pair()
    assert.equal(refused.code, 1)
    assert.match(refused.output, /Wrong PIN/)

    await write('pairing', [{udid: OLD_TV.toUpperCase()}])
    registry.tunnels[OLD_TV] = {udid: OLD_TV, services: {x: {port: '1'}}}
    const paired = await pair('Living Room')
    assert.equal(paired.code, 0)
    assert.match(paired.output, /tunnel is open/)
    assert.deepEqual(await calls(), ['pair undefined', 'pair Living Room'])
})

test('the installed library still has what the script relies on', async(t) => {
    const library = await import('appium-ios-remotexpc').catch(() => null)
    if (!library) {
        t.skip('appium-ios-remotexpc is optional')
        return
    }
    const service = new library.AppleTVTunnelService()
    // Not part of its documented interface.
    assert.equal(typeof service.storage.getAvailableDeviceIds, 'function')
    assert.equal(typeof service.storage.load, 'function')
    const source = await readFile(new URL('../node_modules/appium-ios-remotexpc/build/src/lib/apple-tv/tunnel/tunnel-service.js',
        import.meta.url), 'utf8')
    assert.match(source, /No discovered device matched/)
    for (const name of ['discoverDevices', 'startTunnel', 'disconnect']) {
        assert.equal(typeof service[name], 'function')
    }
    assert.equal(typeof library.TunnelManager.getTunnelPsk, 'function')
    assert.equal(typeof library.discoverServices, 'function')
    assert.equal(typeof library.servicesToCatalog, 'function')
    assert.equal(typeof library.UserInputService, 'function')
    assert.equal(typeof library.AppleTVPairingService.prototype.discoverAndPair, 'function')
})
