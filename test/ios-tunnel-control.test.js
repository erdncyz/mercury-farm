import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {cp, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {isTunnelTransportError, restartTunnel} from '../lib/units/ios-device/plugins/util/ios-tunnel-control.js'

test('connection resets inside the tunnel count as a broken tunnel', () => {
    assert.equal(isTunnelTransportError(Object.assign(new Error('read ECONNRESET'), {code: 'ECONNRESET'})), true)
    assert.equal(isTunnelTransportError(new Error('x', {cause: new Error('RemoteXPC transport error: read ECONNRESET')})), true)
    assert.equal(isTunnelTransportError(new Error('Device does not support native screen streaming')), false)
})

test('waits for a tunnel created after the restart', async() => {
    const entries = [{address: 'fd00::1', createdAt: 100}, {address: 'fd00::2', createdAt: 500}]
    const fetch = async(url, init) => {
        if (init?.method === 'POST') {
            assert.deepEqual(JSON.parse(init.body), {udid: 'UDID', reason: 'read ECONNRESET'})
            return {status: 202, json: async() => ({restartedAt: 400})}
        }
        return {ok: true, json: async() => entries.shift()}
    }
    const entry = await restartTunnel('UDID', {reason: 'read ECONNRESET', fetch, sleep: async() => {}})
    assert.equal(entry.address, 'fd00::2')
})

test('an old tunnel daemon without the restart endpoint asks for an update', async() => {
    const fetch = async() => {
        throw new Error('connect ECONNREFUSED 127.0.0.1:42315')
    }
    await assert.rejects(restartTunnel('UDID', {fetch}), /mercury update/)
})

test('the tunnel daemon restarts tunnel-creation on request, at most once per cooldown', async(t) => {
    const dir = await mkdtemp(join(tmpdir(), 'mercury-tunnel-'))
    t.after(() => rm(dir, {recursive: true, force: true}))
    const scripts = join(dir, 'node_modules/appium-ios-remotexpc/scripts')
    await mkdir(scripts, {recursive: true})
    await writeFile(join(scripts, 'tunnel-creation.mjs'), `
        import {appendFileSync} from 'node:fs'
        appendFileSync(${JSON.stringify(join(dir, 'runs'))}, process.argv.slice(2).join(' ') + '\\n')
        setInterval(() => {}, 1000)
    `)
    await cp(new URL('../scripts/ios-tunnel-daemon.mjs', import.meta.url), join(dir, 'daemon.mjs'))
    const port = 42900 + Math.floor(Math.random() * 90)
    const daemon = spawn(process.execPath, [join(dir, 'daemon.mjs')], {
        env: {...process.env, MERCURY_TUNNEL_CONTROL_PORT: String(port)},
        stdio: 'ignore'
    })
    const exited = new Promise(resolve => daemon.once('exit', resolve))
    t.after(() => daemon.kill('SIGKILL'))
    const runs = async() => (await readFile(join(dir, 'runs'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean)
    const waitFor = async(check) => {
        for (let i = 0; i < 100; i++) {
            if (await check()) {
                return
            }
            await new Promise(resolve => setTimeout(resolve, 50))
        }
        assert.fail('timed out')
    }
    const restart = () => fetch(`http://127.0.0.1:${port}/restart`, {method: 'POST', body: JSON.stringify({udid: 'UDID'})})
        .catch(() => null)

    await waitFor(async() => (await runs()).length === 1 && await restart().then(r => r?.status === 202))
    assert.deepEqual(await runs(), ['--watch-devices --reconnect-retries 0'])
    await waitFor(async() => (await runs()).length === 2)
    assert.equal((await restart()).status, 429)

    daemon.kill('SIGTERM')
    assert.equal(await exited, 0)
})

test('tunnel daemon survives a missing Node executable on the launchd PATH', async(t) => {
    const dir = await mkdtemp(join(tmpdir(), 'mercury-missing-node-'))
    t.after(() => rm(dir, {recursive: true, force: true}))
    const daemon = spawn(process.execPath, ['scripts/ios-tunnel-daemon.mjs'], {
        env: {...process.env, PATH: dir, MERCURY_TUNNEL_CONTROL_PORT: '42998'},
        stdio: ['ignore', 'pipe', 'pipe']
    })
    t.after(() => daemon.kill('SIGKILL'))
    const exited = new Promise(resolve => daemon.once('exit', resolve))
    const line = await Promise.race([
        new Promise(resolve => daemon.stdout.once('data', data => resolve(data.toString()))),
        exited.then(() => 'exited')
    ])
    assert.match(line, /ENOENT/)
    daemon.kill('SIGTERM')
    assert.equal(await exited, 0)
})
