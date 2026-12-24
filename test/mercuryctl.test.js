import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import test from 'node:test'

const PROJECT = path.resolve(import.meta.dirname, '..')
// The command itself is for macOS: it needs its lockf and launchctl.
const onMac = {skip: process.platform !== 'darwin' && 'the mercury command runs on macOS only'}

/** An installation whose docker, curl and launchctl only pretend. */
const install = (t, variables) => {
    const root = mkdtempSync(path.join(tmpdir(), 'mercury-ctl-'))
    t.after(() => rmSync(root, {recursive: true, force: true}))
    for (const folder of ['bin', 'scripts']) {
        mkdirSync(path.join(root, folder))
    }
    for (const script of ['mercuryctl.sh', 'android-toolchain.sh', 'auto-configure-network.sh', 'node-runtime.sh']) {
        cpSync(path.join(PROJECT, 'scripts', script), path.join(root, 'scripts', script))
    }
    writeFileSync(path.join(root, 'scripts', 'variables.env'), variables)
    const stub = (name, body) => writeFileSync(path.join(root, 'bin', name), `#!/bin/bash\n${body}\n`, {mode: 0o755})
    stub('docker', 'exit 0')
    stub('launchctl', 'exit 1')
    // Only Mercury's own address gets the answer of this test; nothing else is there.
    stub('curl', 'for word; do [[ "$word" == https://192.0.2.10:443/ ]] && exit "$ANSWER"; done; exit 7')
    return {
        root,
        stub,
        mercury: (command, answer = 0) => spawnSync('/bin/bash', [path.join(root, 'scripts', 'mercuryctl.sh'), command], {
            encoding: 'utf8',
            env: {...process.env, MERCURY_HOME: root, ANSWER: String(answer), PATH: `${path.join(root, 'bin')}:${process.env.PATH}`}
        })
    }
}

test('status says what to do when Docker drops every connection from the network', onMac, t => {
    const {mercury} = install(t, 'MERCURY_DOMAIN=192.0.2.10\nMERCURY_PORT=443\n')
    // What curl reports when the connection is accepted and dropped at once.
    for (const dropped of [35, 52, 56]) {
        const {status, stderr} = mercury('status', dropped)
        assert.equal(status, 0)
        assert.match(stderr, /https:\/\/192\.0\.2\.10 drops every connection/)
        assert.match(stderr, /Allow privileged port forwarding to external machines/)
    }
    // It answers, nothing listens there, or it does not answer in time: the setting changes nothing about that.
    for (const other of [0, 7, 28]) {
        assert.doesNotMatch(mercury('status', other).stderr, /privileged port/, `curl exit ${other}`)
    }
})

test('an address of this Mac alone is not tried', onMac, t => {
    for (const domain of ['localhost', '127.0.0.1', '']) {
        const {mercury} = install(t, `MERCURY_DOMAIN=${domain}\n`)
        assert.doesNotMatch(mercury('status', 35).stderr, /privileged port/, domain)
    }
})

/** An installation that was started with the address `started`, on a Mac that has 192.0.2.20 now. */
const startedWith = (t, started, variables) => {
    const installation = install(t, variables)
    const {root, stub} = installation
    const restarts = path.join(root, 'restarts')
    stub('docker', `case "$*" in
      *mercury-provider) echo "mercury provider --public-ip ${started} --min-port=12010" ;;
      inspect*) echo running ;;
      *'ps -q'*) echo id ;;
    esac`)
    stub('launchctl', `[[ "$1" != kickstart ]] || echo "$*" >> '${restarts}'; printf '\\tstate = running\\n\\tpid = 4242\\n'`)
    stub('ps', `[[ "$*" == *4242* ]] && echo "node ios-provider --public-ip ${started} --port-range-min 28100"`)
    stub('curl', 'exit 0')
    stub('sleep', 'exit 0')
    stub('route', 'echo "  interface: en7"')
    stub('ipconfig', '[[ "$2" == en7 ]] && echo 192.0.2.20')
    return {...installation, restarts: () => existsSync(restarts) ? readFileSync(restarts, 'utf8').trim().split('\n') : []}
}

test('status tells when the Mac has another address than Mercury was started with', onMac, t => {
    const warning = (started, variables) => startedWith(t, started, variables).mercury('status').stderr
    const old = /started with the address 192\.0\.2\.10\. Its address is (\S+) now\.\n.*mercury up/
    assert.equal(old.exec(warning('192.0.2.10', 'MERCURY_DOMAIN=192.0.2.10\n'))?.[1], '192.0.2.20')
    // The iOS provider writes the new address down when it starts, long before anybody restarts Docker's part.
    assert.equal(old.exec(warning('192.0.2.10', 'MERCURY_DOMAIN=192.0.2.20\n'))?.[1], '192.0.2.20')
    assert.equal(old.exec(warning('192.0.2.10', 'MERCURY_DOMAIN_MODE=manual\nMERCURY_DOMAIN="farm.test"\n'))?.[1], 'farm.test')

    assert.doesNotMatch(warning('192.0.2.20', 'MERCURY_DOMAIN=192.0.2.20\n'), old)
    // Whoever sets an address does not want the one of the Mac.
    assert.doesNotMatch(warning('192.0.2.10', 'MERCURY_DOMAIN_MODE=manual\nMERCURY_DOMAIN=192.0.2.10\n'), old)
})

test('up takes the new address over for the devices of the iOS provider, too', onMac, t => {
    const moved = startedWith(t, '192.0.2.10', 'MERCURY_DOMAIN=192.0.2.10\n')
    const {status, stdout, stderr} = moved.mercury('up')
    assert.equal(status, 0, stderr)
    assert.match(stdout, /running at https:\/\/192\.0\.2\.20$/m)
    assert.deepEqual(moved.restarts(), [`kickstart -k gui/${process.getuid()}/com.mercury.ios-provider`])

    // Its devices may be in use: nothing restarts it without a reason.
    const same = startedWith(t, '192.0.2.20', 'MERCURY_DOMAIN=192.0.2.20\n')
    assert.equal(same.mercury('up').status, 0)
    assert.deepEqual(same.restarts(), [])
})

test('commands that only look work while another one is running, and one that changes something waits its turn', onMac, async t => {
    const {root, mercury} = install(t, 'MERCURY_DOMAIN=localhost\n')
    const other = spawn('/usr/bin/lockf', ['-k', path.join(root, '.update.lock'), '/bin/bash', '-c', 'echo running; read -r'])
    t.after(() => other.stdin.end())
    await once(other.stdout, 'data')
    // An update at work leaves this until it is done. Nobody may take it for an interrupted one.
    writeFileSync(path.join(root, '.update-in-progress'), `${root}/no-such-release\n0\n`)

    for (const command of ['status', 'version', 'help']) {
        const {status, stderr} = mercury(command)
        assert.equal(status, 0, `${command}: ${stderr}`)
        assert.doesNotMatch(stderr, /still running|Recovering/)
    }
    for (const command of ['up', 'update', 'ios-tunnel']) {
        const {status, stderr} = mercury(command)
        assert.notEqual(status, 0, command)
        assert.match(stderr, /Another mercury command is still running/)
    }
})
