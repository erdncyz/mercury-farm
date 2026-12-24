import assert from 'node:assert/strict'
import {execFileSync, spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'

const root = path.resolve(import.meta.dirname, '..')
const INSTALLER = path.join(root, 'scripts/install-ios-native.sh')
const PATCH = path.join(root, 'lib/units/ios-device/plugins/native/fastinput-helper.patch')

test('the touch helper is built with Mercury\'s change, and again when an update changes its source', {
    skip: process.platform !== 'darwin' && 'the helper is for macOS only'
}, async t => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'mercury-native-')))
    t.after(() => rmSync(dir, {recursive: true, force: true}))

    // A git that only notes what it is asked, and a source whose build makes a helper that sleeps.
    const bin = path.join(dir, 'bin')
    const asked = path.join(dir, 'git.log')
    mkdirSync(bin)
    writeFileSync(path.join(bin, 'git'), `#!/bin/bash
echo "$*" >> "${asked}"
if [[ "$1" == init ]]; then
  mkdir -p "$3/fastinput"
  touch "$3/LICENSE" "$3/fastinput/LICENSE"
  cat > "$3/fastinput/build.sh" <<'BUILD'
mkdir -p "$1"
printf '%s\\n' '#!/bin/bash' 'exec -a "$0" sleep "$@"' > "$1/fastinput-helper"
BUILD
fi
`, {mode: 0o755})

    const home = path.join(dir, 'home')
    const helper = path.join(home, 'native', 'fastinput-helper')
    const run = mode => {
        const {status, stdout, stderr} = spawnSync('/bin/bash', [INSTALLER, mode], {
            encoding: 'utf8',
            env: {...process.env, MERCURY_HOME: home, PATH: `${bin}:${process.env.PATH}`}
        })
        assert.equal(stderr, '', stdout)
        return status
    }

    assert.notEqual(run('fastinput-current'), 0, 'there is no helper yet')
    assert.ok(!existsSync(asked), 'asking builds nothing')
    assert.equal(run('fastinput'), 0)
    assert.match(readFileSync(asked, 'utf8'), new RegExp(`apply ${PATCH}\\n`))
    assert.equal(run('fastinput-current'), 0)

    // An installation from before the source had a note, or with another source.
    writeFileSync(`${helper}.source`, 'another source\n')
    assert.notEqual(run('fastinput-current'), 0)
    const running = spawn(helper, ['60'])
    t.after(() => running.kill())
    const ended = once(running, 'exit')
    while (spawnSync('pgrep', ['-f', `^${helper} 60`]).status) {
        await delay(20)
    }
    assert.equal(run('fastinput'), 0)
    assert.deepEqual(await ended, [null, 'SIGTERM'], 'the old build does not stay in use')
    assert.equal(run('fastinput-current'), 0)
})

test('Mercury\'s change to the touch helper is a complete patch', () => {
    const changed = execFileSync('git', ['apply', '--numstat', PATCH], {cwd: tmpdir(), encoding: 'utf8'})
    assert.match(changed, /^\d+\t\d+\tfastinput\/Sources\/fastinput_main\.m\n$/)
})
