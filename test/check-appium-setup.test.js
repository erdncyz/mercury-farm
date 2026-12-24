import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import test from 'node:test'

const SCRIPT = path.resolve(import.meta.dirname, '..', 'scripts', 'check-appium-setup.sh')

/**
 * The output of the check on a Mac that has every command, as every Mac has java and xcodebuild.
 * Its shell has a JAVA_HOME, which launchd does not hand to Appium.
 */
const check = (t, {javaHome, xcode}) => {
    const root = mkdtempSync(path.join(tmpdir(), 'mercury check '))
    t.after(() => rmSync(root, {recursive: true, force: true}))
    const bin = path.join(root, 'bin')
    const scripts = path.join(root, 'scripts')
    mkdirSync(bin)
    mkdirSync(scripts)
    cpSync(SCRIPT, path.join(scripts, 'check-appium-setup.sh'))

    const stub = (file, body) => writeFileSync(file, `#!/bin/bash\n${body}\n`, {mode: 0o755})
    for (const command of ['node', 'npm', 'adb', 'java', 'idevice_id', 'appium']) {
        stub(path.join(bin, command), 'exit 0')
    }
    stub(path.join(bin, 'xcodebuild'), xcode ? 'exit 0' : 'exit 1')
    stub(path.join(scripts, 'android-toolchain.sh'), javaHome ? `echo 'JAVA_HOME=${javaHome}'` : 'env | grep ^JAVA_HOME=')

    return spawnSync('/bin/bash', [path.join(scripts, 'check-appium-setup.sh')], {
        env: {HOME: root, MERCURY_HOME: root, JAVA_HOME: '/java of the shell', PATH: `${bin}:/usr/bin:/bin`},
        encoding: 'utf8'
    }).stdout
}

test('the Appium check says when Java or Xcode is missing', t => {
    const missing = check(t, {})
    assert.match(missing, /^\[FAIL\] Java 17 or later is missing/m)
    assert.match(missing, /^\[FAIL\] Xcode is missing or not set up/m)

    const installed = check(t, {javaHome: '/java 17', xcode: true})
    assert.match(installed, /^\[OK\] java is installed$/m)
    assert.match(installed, /^\[OK\] xcodebuild is installed$/m)
})
