import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import test from 'node:test'

const PROJECT = path.resolve(import.meta.dirname, '..')
// Appium runs next to the devices, as a launchd job of the Mac.
const onMac = {skip: process.platform !== 'darwin' && 'Mercury installs Appium on macOS only'}

/** A Mac on which launchctl and curl only pretend, and npm leaves out what it would have to download. */
const prepare = t => {
    const root = mkdtempSync(path.join(tmpdir(), 'mercury-appium-'))
    t.after(() => rmSync(root, {recursive: true, force: true}))
    const bin = path.join(root, 'node', 'current', 'bin')
    const plugin = path.join(root, 'release', 'lib', 'appium-plugin')
    const scripts = path.join(root, 'release', 'scripts')
    for (const folder of [bin, plugin, scripts]) {
        mkdirSync(folder, {recursive: true})
    }
    for (const script of ['install-appium.sh', 'start-appium.sh']) {
        cpSync(path.join(PROJECT, 'scripts', script), path.join(scripts, script))
    }
    writeFileSync(path.join(plugin, 'package.json'), JSON.stringify({name: 'mercury-appium-plugin', version: '1.0.0'}))

    symlinkSync(process.execPath, path.join(bin, 'node'))
    const stub = (file, body) => writeFileSync(file, `#!/bin/bash\n${body}\n`, {mode: 0o755})
    stub(path.join(scripts, 'android-toolchain.sh'), 'exit 0')
    stub(path.join(bin, 'curl'), 'exit 0')
    stub(path.join(bin, 'launchctl'), '[[ "$1" != print ]]')
    stub(path.join(bin, 'npm'), `for word; do shift; [[ "$word" == appium*@* ]] || set -- "$@" "$word"; done
PATH='${process.env.PATH}' exec npm "$@"`)

    const home = path.join(root, 'appium')
    const env = {...process.env, HOME: root, MERCURY_HOME: root, npm_config_offline: 'true', npm_config_update_notifier: 'false'}
    delete env.APPIUM_HOME
    const run = (command, args, cwd = root) => {
        const {status, stdout, stderr} = spawnSync(command, args, {cwd, env, encoding: 'utf8'})
        assert.equal(status, 0, stdout + stderr)
    }
    return {root, home, plugin, install: () => run('/bin/bash', [path.join(scripts, 'install-appium.sh')]), run}
}

test('Appium keeps a copy of Mercury\'s plugin when somebody updates a driver', onMac, t => {
    const {root, home, plugin, install, run} = prepare(t)
    const installed = path.join(home, 'node_modules', 'mercury-appium-plugin')
    install()
    assert.equal(lstatSync(installed).isSymbolicLink(), false)

    // What "appium driver update" does. A plugin that is only linked does not find the packages of this folder.
    const driver = path.join(root, 'driver')
    mkdirSync(driver)
    writeFileSync(path.join(driver, 'package.json'), JSON.stringify({name: 'some-driver', version: '1.0.0'}))
    run('npm', ['install', '--save-dev', '--no-progress', '--no-audit', driver], home)
    assert.equal(lstatSync(installed).isSymbolicLink(), false)

    // The version of the plugin stays the same from release to release.
    writeFileSync(path.join(plugin, 'index.js'), 'export const isNew = true')
    install()
    assert.equal(readFileSync(path.join(installed, 'index.js'), 'utf8'), 'export const isNew = true')
})
