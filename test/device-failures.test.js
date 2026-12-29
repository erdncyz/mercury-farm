import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {mkdtemp, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PassThrough} from 'node:stream'
import test from 'node:test'
import {AdbFailError} from '@u4/adbkit'
import db from '../lib/db/index.js'
import dbapi from '../lib/db/api.js'
import androidFiles from '../lib/units/device/plugins/filesystem.js'
import install from '../lib/units/device/plugins/install.js'
import shell from '../lib/units/device/plugins/shell.js'
import filesystem from '../lib/units/ios-device/plugins/filesystem.js'
import vncGroup from '../lib/units/vnc-device/plugins/group.js'
import logger from '../lib/util/logger.js'
import {Any} from '../lib/wire/google/protobuf/any.js'
import {WireRouter} from '../lib/wire/router.js'
import wireutil from '../lib/wire/util.js'
import {
    Envelope, FileSystemGetMessage, FileSystemListMessage, InstallMessage, ShellCommandMessage, ShellKeepAliveMessage,
    TransactionDoneMessage, TransactionProgressMessage
} from '../lib/wire/wire.js'
import {useSimulatorHome} from './fakes/simulator.js'

// An error that a plugin does not catch ends the whole worker of the device. Here it fails the test.

const warnings = []
logger.on('entry', ({priority, message}) => priority >= logger.Level.WARNING && warnings.push(message))
test.beforeEach(() => warnings.splice(0))

/** Sends the plugin what the page sends and gathers the answers up to the last one. */
const ask = (router, answers, type, message) => new Promise(resolve => {
    const output = []
    answers.receive = ([channel, data]) => {
        const {message: packed} = Envelope.fromBinary(data)
        const answer = [TransactionProgressMessage, TransactionDoneMessage].find(({typeName}) => Any.typeNameToUrl(typeName) === packed.typeUrl)
        const {success, data: text, body} = Any.unpack(packed, answer)
        assert.equal(channel, 'tx.1')
        if (answer === TransactionDoneMessage) {
            resolve({output: output.join(''), success, text, ...body && {body: JSON.parse(body)}})
            return
        }
        output.push(text)
    }
    router.handler()('solo', wireutil.pack(type, type.create(message), 'tx.1'))
})

const startShell = async run => {
    const router = new WireRouter()
    const answers = {}
    const channels = []
    await shell.invoke({serial: 'phone-1'}, {getDevice: () => ({shell: run})}, router, {send: message => answers.receive(message)}, {
        subscribe: channel => channels.push(channel),
        unsubscribe: channel => channels.splice(channels.indexOf(channel), 1)
    })
    return {
        run: command => ask(router, answers, ShellCommandMessage, {command, timeout: 50}),
        left: async() => {
            await new Promise(setImmediate)
            return [...channels, ...router.emitter.listeners(ShellKeepAliveMessage.typeName)]
        }
    }
}

test('a shell command sends its output and leaves nothing behind', async() => {
    const commands = []
    const device = await startShell(async command => {
        commands.push(command)
        const stream = new PassThrough()
        stream.write('sdcard\n')
        // The second one never ends by itself.
        return command === 'ls' ? stream.end() : stream
    })
    assert.deepEqual(await device.run('adb shell ls'), {output: 'sdcard\n', success: true, text: 'success'})
    assert.deepEqual(await device.run('top'), {output: 'sdcard\n', success: true, text: 'success'})
    assert.deepEqual(commands, ['ls', 'top'])
    assert.deepEqual(await device.left(), [])
})

test('a shell command that adb refuses gets an answer', async() => {
    const device = await startShell(async command => {
        throw new AdbFailError('device offline', `shell:${command}`)
    })
    const {success, text} = await device.run('ls')
    assert.equal(success, false)
    assert.match(text, /device offline/)
    assert.match(warnings.join(), /^Shell command "ls" failed: AdbFailError: .*device offline/)
    assert.deepEqual(await device.left(), [])
})

test('a shell command that breaks off gets an answer', async() => {
    const device = await startShell(async() => {
        const stream = new PassThrough()
        stream.write('sdcard\n')
        setImmediate(() => stream.destroy(new Error('read ECONNRESET')))
        return stream
    })
    assert.deepEqual(await device.run('ls'), {output: 'sdcard\n', success: false, text: 'read ECONNRESET'})
    assert.deepEqual(await device.left(), [])
})

test('a file from a simulator that the storage does not take gets an answer', async t => {
    await useSimulatorHome(t, 'iphone-1')
    const router = new WireRouter()
    const answers = {}
    await filesystem.invoke({serial: 'iphone-1', isSimulator: true}, router, {send: message => answers.receive(message)}, {
        store: async(type, stream) => {
            await stream.toArray()
            throw new Error('Upload failed: HTTP 500')
        }
    })
    const {success, text} = await ask(router, answers, FileSystemGetMessage, {file: '/media/photo.jpg', jwt: 'x'})
    assert.deepEqual({success, text}, {success: false, text: 'Upload failed: HTTP 500'})
    assert.deepEqual(warnings, ['Unable to retrieve "/media/photo.jpg": Error: Upload failed: HTTP 500'])
})

test('an Android folder that cannot be opened is not shown as an empty one', async() => {
    const router = new WireRouter()
    const answers = {}
    const words = {
        '/sdcard/DCIM': '',
        '/gone': 'ls: /gone/: No such file or directory\n',
        '/data/data': 'ls: /data/data/: Permission denied\n',
        '/system/build.prop': 'ls: /system/build.prop/: Not a directory\n'
    }
    const phone = {
        // ADB answers the same for all of them.
        readdir: async() => [],
        shell: async([command, dir]) => new PassThrough().end(command === 'ls' ? words[dir.slice(0, -1)] : '')
    }
    await androidFiles.invoke({serial: 'phone-1'}, {getDevice: () => phone}, router, {send: message => answers.receive(message)}, {})
    const open = async dir => {
        const {success, text} = await ask(router, answers, FileSystemListMessage, {dir})
        return [success, text]
    }
    assert.deepEqual(await open('/sdcard/DCIM'), [true, 'success'])
    assert.deepEqual(await open('/gone'), [false, 'No such file or folder'])
    assert.deepEqual(await open('/data/data'), [false, 'The device does not let this folder be read'])
    assert.deepEqual(await open('/system/build.prop'), [false, 'This is not a folder'])
})

test('an Android app without its manifest is refused', async() => {
    const router = new WireRouter()
    const answers = {}
    const untouched = new Proxy({}, {get: (target, name) => assert.fail(`used ${String(name)}`)})
    await install.invoke({serial: 'phone-1'}, untouched, router, {send: message => answers.receive(message)}, untouched, {tv: false})
    for (const manifest of ['', 'null', '<manifest/>']) {
        const {success, text} = await ask(router, answers, InstallMessage, {
            href: '/app.apk', launch: true, manifest, installFlags: [], isApi: false, jwt: ''
        })
        assert.deepEqual({success, text}, {success: false, text: 'INSTALL_PARSE_FAILED_BAD_MANIFEST'})
    }
})

/** A phone that installs every app. `run` installs one after a change to the phone and returns what the page hears. */
const startInstaller = async t => {
    const dir = await mkdtemp(join(tmpdir(), 'mercury-install-'))
    t.after(() => rm(dir, {recursive: true}))
    const path = join(dir, 'app.apk')
    await writeFile(path, 'apk')
    let removed = 0
    const phone = {
        push: async() => Object.assign(new EventEmitter(), {waitForEnd: async() => {}}),
        stat: async() => ({size: 3}),
        shell: async() => new PassThrough().end('Success\n'),
        startActivity: async() => {}
    }
    const router = new WireRouter()
    const answers = {}
    await install.invoke({serial: 'phone-1'}, {getDevice: () => phone}, router, {
        send: message => answers.receive(message)
    }, {download: async() => ({path, cleanup: async() => removed++})}, {tv: false})
    const run = async(changes, launcherActivities = [{name: '.Main'}]) => {
        const original = {...phone}
        Object.assign(phone, changes)
        const {success, text, body} = await ask(router, answers, InstallMessage, {
            href: '/app.apk', launch: true, installFlags: [], isApi: false, jwt: '',
            manifest: JSON.stringify({package: 'com.example', application: {launcherActivities}})
        })
        Object.assign(phone, original)
        return [success, text, body]
    }
    return {run, removed: () => removed}
}

const broken = message => async() => {
    throw new Error(message)
}

test('the page hears why an Android app was not installed, or not opened', async t => {
    const {run, removed} = await startInstaller(t)
    assert.deepEqual(await run(), [true, 'Installed successfully', undefined])
    assert.deepEqual(await run({startActivity: broken('Permission Denial')}), [true, 'Installed successfully', {launchError: 'Permission Denial'}])
    assert.deepEqual(await run({push: broken('No space left on device')}), [false, 'No space left on device', undefined])
    assert.deepEqual(await run({shell: async() => new PassThrough().end('Failure [INSTALL_FAILED_OLDER_SDK]\n')}),
        [false, 'Failure [INSTALL_FAILED_OLDER_SDK]', undefined])
    // Each time the downloaded file is gone from the provider.
    assert.equal(removed(), 4)
})

test('an app with an icon for every season opens with the one that is switched on', async t => {
    const {run} = await startInstaller(t)
    const icons = [{name: '.Winter', enabled: false}, {name: '.Default'}]
    const open = async(isOn, otherwise = 'Activity class {com.example/com.example.Icon} does not exist.') => {
        const tried = []
        const [, , body] = await run({startActivity: async({component}) => {
            tried.push(component)
            if (!isOn(component)) {
                throw new Error(otherwise)
            }
        }}, icons)
        return [...tried, body?.launchError]
    }

    assert.deepEqual(await open(name => name === 'com.example/.Default'), ['com.example/.Default', undefined])
    // The app has changed its icon earlier, and the phone has kept that through the update.
    assert.deepEqual(await open(name => name === 'com.example/.Winter'), ['com.example/.Default', 'com.example/.Winter', undefined])
    assert.deepEqual(warnings, [])
    assert.deepEqual(await open(() => false), ['com.example/.Default', 'com.example/.Winter',
        'Activity class {com.example/com.example.Icon} does not exist.'])
    // It is the right one, so another one would only hide the reason.
    assert.deepEqual(await open(() => false, 'Permission Denial'), ['com.example/.Default', 'Permission Denial'])
    assert.equal(warnings.length, 2)
})

test('a VNC device is taken although the database does not answer', async t => {
    t.mock.method(db, 'connect', async() => {})
    t.mock.method(dbapi, 'enhanceStatusChangedAt', async() => {
        throw new Error('connection 1 to mongo closed')
    })
    const channels = Object.assign(new EventEmitter(), {register() {}, unregister() {}, updateTimeout() {}, keepalive() {}, hold() {}})
    const group = await vncGroup.invoke({serial: 'vnc-1', groupTimeout: 900}, {channel: 'solo'}, new WireRouter(), {send() {}},
        {subscribe() {}, unsubscribe() {}}, channels)
    await group.join({group: 'owner', name: 'Ayse', email: 'ayse@example.com'}, 900, null)
    await new Promise(setImmediate)
    assert.equal((await group.get()).email, 'ayse@example.com')
    assert.deepEqual(warnings, ['Could not store how long the session may last: Error: connection 1 to mongo closed'])
})
