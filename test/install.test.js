import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import test from 'node:test'

const INSTALLER = path.resolve(import.meta.dirname, '../scripts/install.sh')

test('the installer brings back a release whose files are gone, with the settings as they were', {
    skip: process.platform !== 'darwin' && 'the installer is for macOS only'
}, t => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'mercury-install-')))
    t.after(() => rmSync(root, {recursive: true, force: true}))

    // A bundle with little more than its names, and a docker that only pretends.
    const bundle = path.join(root, 'mercury-farm')
    for (const folder of ['bin', 'release', 'mercury-farm/scripts']) {
        mkdirSync(path.join(root, folder), {recursive: true})
    }
    for (const [file, text] of Object.entries({
        '.release-version': 'v9.9.9\n',
        '.image-reference': 'unused\n',
        'docker-compose-macos.yaml': 'services: {}\n',
        'scripts/variables.env': 'MERCURY_DOMAIN=\nMERCURY_SECRET=nosecret\n'
    })) {
        writeFileSync(path.join(bundle, file), text)
    }
    const release = path.join(root, 'release')
    execFileSync('tar', ['-czf', path.join(release, 'mercury-farm-macos.tar.gz'), '-C', root, 'mercury-farm'])
    writeFileSync(path.join(release, 'mercury-farm-macos.tar.gz.sha256'),
        execFileSync('shasum', ['-a', '256', 'mercury-farm-macos.tar.gz'], {cwd: release}))
    writeFileSync(path.join(root, 'bin', 'docker'), '#!/bin/bash\nexit 0\n', {mode: 0o755})

    const home = path.join(root, 'home')
    const settings = path.join(home, 'config', 'variables.env')
    const install = () => {
        const {status, stdout, stderr} = spawnSync('/bin/bash', [INSTALLER, '--android-only'], {
            encoding: 'utf8',
            env: {
                ...process.env,
                MERCURY_HOME: home,
                MERCURY_DOWNLOAD_BASE: `file://${release}`,
                MERCURY_LOCAL_IMAGE: 'mercury-farm:dev',
                PATH: `${path.join(root, 'bin')}:${process.env.PATH}`
            }
        })
        assert.equal(status, 0, stdout + stderr)
        assert.equal(realpathSync(path.join(home, 'current')), path.join(home, 'releases', 'v9.9.9'))
        assert.match(readFileSync(path.join(home, 'current', '.release-version'), 'utf8'), /v9\.9\.9/)
    }

    install()
    appendFileSync(settings, 'MERCURY_ROKUS=192.168.1.40=secret\n')
    const before = readFileSync(settings, 'utf8')
    assert.doesNotMatch(before, /nosecret/)

    rmSync(path.join(home, 'releases', 'v9.9.9'), {recursive: true})
    install()
    assert.equal(readFileSync(settings, 'utf8'), before)
})
