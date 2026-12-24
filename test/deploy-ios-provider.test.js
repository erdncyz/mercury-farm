import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

const deploy = fileURLToPath(new URL('../scripts/deploy-ios-provider-runtime.sh', import.meta.url))

// The iOS provider runs next to the devices, as a launchd job of the Mac.
const onMac = {skip: process.platform !== 'darwin' && 'Mercury installs the iOS provider on macOS only'}

test('an update whose iOS provider does not start says why and leaves the one before in place', onMac, t => {
    const root = mkdtempSync(join(tmpdir(), 'mercury-deploy-'))
    t.after(() => rmSync(root, {recursive: true, force: true}))
    const write = (path, content = '') => {
        mkdirSync(dirname(join(root, path)), {recursive: true})
        writeFileSync(join(root, path), content)
        chmodSync(join(root, path), 0o755)
    }
    const runtime = 'home/.mercury-farm-runtime'
    // launchd starts the provider, which writes into the folder of its version.
    const agent = says => `#!/bin/bash\necho "${says}" >> "$HOME/.mercury-farm-runtime/ios-provider.launchd.err.log"\n`

    cpSync(deploy, join(root, 'release/scripts/deploy-ios-provider-runtime.sh'))
    write('release/scripts/install-ios-provider-launchagent.sh', agent('TypeError: the new one is broken'))
    write('release/scripts/install-ios-native.sh')
    write('release/scripts/node-runtime.sh', `#!/bin/bash\necho "${join(root, 'bin')}"\n`)
    write('release/WebDriverAgent/WebDriverAgent.xcodeproj/project.pbxproj')
    write(`${runtime}/scripts/install-ios-provider-launchagent.sh`, agent('the old one is back'))
    write(`${runtime}/ios-provider.launchd.err.log`, 'what the old one said\n')
    for (const command of ['launchctl', 'npm', 'sleep']) {
        write(`bin/${command}`, '#!/bin/bash\n')
    }

    const {status, stderr} = spawnSync('/bin/bash', [join(root, 'release/scripts/deploy-ios-provider-runtime.sh')], {
        encoding: 'utf8', env: {HOME: join(root, 'home'), PATH: `${join(root, 'bin')}:/usr/bin:/bin`}
    })
    assert.equal(status, 1)
    assert.match(stderr, /did not remain running.*\nTypeError: the new one is broken\nRestoring the previous/)
    assert.equal(readFileSync(join(root, runtime, 'ios-provider.launchd.err.log'), 'utf8'), 'what the old one said\nthe old one is back\n')
})
