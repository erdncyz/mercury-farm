import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {basename, join} from 'node:path'
import test from 'node:test'
import {setTimeout as sleep} from 'node:timers/promises'
import {WebosTv} from '../lib/units/tv-device/drivers/webos.js'
import {TvInput} from '../lib/units/tv-device/support/input.js'
import {readIpk} from '../lib/units/tv-device/support/ipk.js'
import {SsapClient} from '../lib/units/tv-device/support/ssap.js'
import {TV_ERRORS} from '../lib/units/tv-device/support/tv-error.js'
import {TvStore} from '../lib/units/tv-device/support/tv-store.js'
import {readAnswers, readOutcome} from '../lib/units/tv-device/support/webos-developer.js'
import {ipk} from './fakes/ipk.js'
import {startFakeLgTv} from './fakes/lg-tv.js'

const until = async(check, what) => {
    for (let tries = 0; tries < 100; tries++) {
        if (await check()) {
            return
        }
        await sleep(20)
    }
    throw new Error(`Never happened: ${what}`)
}

const withTv = (options, run) => async t => {
    const fake = await startFakeLgTv(options)
    const folder = await mkdtemp(join(tmpdir(), 'lg-store-'))
    // ssh would misread such a path if it were not told how to take it.
    const store = new TvStore(join(folder, 'keys 100%h'))
    const opened = []
    const open = (settings = {}) => {
        const tv = new WebosTv({host: '127.0.0.1', store, ports: fake.ports, ...settings})
        opened.push(tv)
        return tv
    }
    const path = process.env.PATH
    process.env.PATH = `${fake.home}:${path}`
    try {
        await run({fake, open, store, folder, t})
    }
    finally {
        process.env.PATH = path
        opened.forEach(tv => tv.close())
        await fake.stop()
        await rm(folder, {recursive: true, force: true})
    }
}

/** A TV that knows Mercury already. */
const paired = async(open, settings) => {
    const tv = open(settings)
    await tv.open()
    await tv.pair({onPrompt: () => {}})
    await tv.connect()
    return tv
}

test('tells which TV it is before anybody is asked', withTv({uuid: 'uuid-1'}, async({fake, open}) => {
    const tv = open()
    await tv.open()
    assert.deepEqual(tv.identity, {
        serial: 'uuid-1', platform: 'webOS', manufacturer: 'LG', model: 'OLED55C9PLA', marketName: 'OLED55C9PLA',
        product: '', version: '9.2.0', macAddress: '', width: 1920, height: 1080
    })
    assert.deepEqual(fake.requests, ['hello', 'system/getSystemInfo'])
    assert.equal(fake.prompts, 0)

    // The worker never makes the question appear; only the provider does.
    await assert.rejects(tv.connect(), {code: TV_ERRORS.PAIRING_NEEDED})
    assert.equal(fake.registrations.length, 0)
}))

test('is accepted on the TV once and keeps the key to itself', withTv({uuid: '../uuid 2'}, async({fake, open, store, folder}) => {
    const tv = open()
    await tv.open()
    let asked = 0
    await tv.pair({onPrompt: () => {
        asked += 1
    }})
    assert.equal(asked, 1)
    assert.equal(tv.identity.macAddress, 'aa:bb:cc:00:00:03')

    // Mercury speaks for itself and asks only for what LG's own SDK lets an app ask for.
    const [{manifest, pairingType}] = fake.registrations
    assert.deepEqual(Object.keys(manifest).sort(), ['manifestVersion', 'permissions'])
    assert.equal(pairingType, 'PROMPT')
    assert.ok(manifest.permissions.includes('CONTROL_MOUSE_AND_KEYBOARD'))

    // The serial comes from the network, so it must not lead out of the folder.
    const keys = store.directory
    assert.deepEqual(await readdir(folder), [basename(keys)])
    const [file] = await readdir(keys)
    assert.equal(file, '___uuid_2.json')
    if (process.platform !== 'win32') {
        assert.equal((await stat(keys)).mode & 0o777, 0o700)
        assert.equal((await stat(join(keys, file))).mode & 0o777, 0o600)
    }
    const saved = JSON.parse(store.read('../uuid 2', 'json'))
    assert.match(saved.certificate, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/)

    const again = open()
    await again.open()
    await again.connect()
    assert.equal(fake.prompts, 1)
}))

test('does not show the key to a TV with another certificate', withTv({uuid: 'uuid-3'}, async({fake, open, store}) => {
    await paired(open)
    const other = await startFakeLgTv({uuid: 'uuid-3'})
    try {
        const tv = open({ports: other.ports})
        await tv.open()
        await assert.rejects(tv.connect(), {code: TV_ERRORS.PAIRING_NEEDED})
        assert.equal(other.registrations.length, 0)

        const key = JSON.parse(store.read('uuid-3', 'json')).key
        await tv.pair({onPrompt: () => {}})
        assert.equal(other.registrations[0]['client-key'], undefined)
        assert.notEqual(JSON.parse(store.read('uuid-3', 'json')).key, key)
    }
    finally {
        await other.stop()
    }

    const plain = await startFakeLgTv({uuid: 'uuid-3', secure: false})
    try {
        const tv = open({ports: plain.ports})
        await tv.open()
        await assert.rejects(tv.pair({onPrompt: () => {}}), /no encrypted connection/)
        assert.equal(plain.registrations.length, 0)
    }
    finally {
        await plain.stop()
    }
}))

test('works with an old TV that has no encrypted address', withTv({secure: false, uuid: 'old', version: '3.9'}, async({fake, open, store}) => {
    const tv = await paired(open)
    await tv.key('home')
    await until(() => fake.buttons.length, 'the button')
    assert.equal(JSON.parse(store.read('old', 'json')).certificate, '')
}))

test('tells a refusal from a question nobody answered', async t => {
    await t.test('refused', withTv({answer: 'refuse'}, async({open}) => {
        const tv = open()
        await tv.open()
        await assert.rejects(tv.pair({onPrompt: () => {}}), {code: TV_ERRORS.PAIRING_REFUSED})
    }))
    await t.test('ignored', withTv({answer: 'ignore'}, async({open}) => {
        const tv = open({promptTimeoutMs: 100})
        await tv.open()
        await assert.rejects(tv.pair({onPrompt: () => {}}), {code: TV_ERRORS.PAIRING_EXPIRED})
    }))
    await t.test('still starting', withTv({}, async({fake, open}) => {
        await paired(open)
        fake.booting = true
        const tv = open()
        await tv.open()
        await assert.rejects(tv.connect(), error => !error.code && /503 not ready/.test(error.message))
    }))
})

test('asks nobody when the key could not be kept', withTv({}, async({fake, folder}) => {
    const blocked = join(folder, 'file')
    await writeFile(blocked, '')
    const tv = new WebosTv({host: '127.0.0.1', store: new TvStore(join(blocked, 'keys')), ports: fake.ports})
    await tv.open()
    await assert.rejects(tv.pair({onPrompt: () => {}}), /cannot keep the keys/)
    assert.equal(fake.prompts, 0)
    tv.close()
}))

test('presses the buttons of the remote and types into the open field', withTv({}, async({fake, open}) => {
    const tv = await paired(open)
    const input = new TvInput(tv)
    const wrong = assert.rejects(input.press('power'), /no "power" button/)
    await Promise.all([
        ...['home', 'dpad_left', 'dpad_center', 'back', 'volume_up', 'page_down'].map(key => input.press(key)), wrong
    ])
    assert.deepEqual(fake.buttons, ['HOME', 'LEFT', 'ENTER', 'BACK', 'VOLUMEUP', 'CHANNELDOWN'])

    fake.buttons.length = 0
    fake.playing = true
    await input.press('media_play_pause')
    fake.playing = false
    await input.press('media_play_pause')
    await input.press('enter')
    assert.deepEqual(fake.buttons, ['PAUSE', 'PLAY', 'ENTER'])

    await assert.rejects(input.type('lost'), /No text field is open/)
    fake.openTextField(true)
    await until(() => tv.typing, 'the field is open')
    await Promise.all([input.type('m'), input.type('er'), input.type('kür'), input.press('del'), input.type('r'), input.press('enter')])
    assert.equal(fake.text, 'merkür'.slice(0, -1) + 'r')
    assert.equal(fake.enters, 1)
    assert.equal(fake.buttons.length, 3)
}))

test('a held key does not pile up behind a slow TV', async() => {
    const presses = []
    const input = new TvInput({
        keyPauseMs: 0,
        key: async key => {
            presses.push(key)
            await sleep(30)
        },
        text: async() => {}
    })
    for (let index = 0; index < 20; index++) {
        input.keyDown('dpad_down')
        await sleep(5)
    }
    input.keyUp('dpad_down')
    assert.ok(presses.length > 1 && presses.length < 6, String(presses.length))
    await input.press('dpad_up')
    assert.equal(presses.at(-1), 'dpad_up')
})

test('starts, closes and lists apps and opens addresses', withTv({}, async({fake, open}) => {
    const tv = await paired(open)
    assert.deepEqual(await tv.apps(), [
        {id: 'netflix', name: 'Netflix', version: ''}, {id: 'com.webos.app.browser', name: 'Web Browser', version: ''}
    ])
    await tv.launch('netflix')
    assert.equal(fake.front, 'netflix')
    await until(() => tv.app === 'netflix', 'the TV told about the app')
    await tv.end()
    assert.equal(fake.front, 'com.webos.app.home')
    await until(() => tv.app === 'com.webos.app.home', 'the TV told about its home screen')
    const requests = fake.requests.length
    await tv.end()
    assert.equal(fake.requests.length, requests, 'the home screen is not closed')

    await assert.rejects(tv.launch('gone'), {code: TV_ERRORS.COMMAND_REFUSED, message: /was not found/})
    await tv.openLink('https://example.com/?a=1')
    assert.deepEqual(fake.opened, ['https://example.com/?a=1'])
    for (const link of ['file:///etc/passwd', 'netflix', '']) {
        await assert.rejects(tv.openLink(link), /only http and https/)
    }
}))

test('shows the screen, and why there is nothing to see', async t => {
    await t.test('a picture', withTv({}, async({fake, open}) => {
        const tv = await paired(open)
        assert.deepEqual(await tv.picture(), {image: fake.picture})
        fake.setPower('Active Standby')
        await until(() => tv.asleep, 'standby')
        assert.deepEqual(await tv.picture(), {missing: 'standby'})
        await tv.begin()
        assert.equal(fake.power, 'Active')

        fake.setPower('Active Standby')
        await until(() => tv.asleep, 'standby')
        const buttons = [...fake.buttons]
        await tv.key('home')
        assert.equal(fake.power, 'Active')
        assert.deepEqual(fake.buttons, buttons, 'the key only switches the TV on')
    }))
    await t.test('software without it', withTv({missing: ['tv/executeOneShot', 'com.webos.service.tvpower/power/getPowerState']}, async({open}) => {
        const tv = await paired(open)
        assert.deepEqual(await tv.picture(), {missing: 'unsupported'})
        await tv.begin()
    }))
})

test('notices when the TV leaves', withTv({}, async({fake, open}) => {
    const tv = await paired(open)
    const lost = new Promise(resolve => {
        tv.onLost = resolve
    })
    fake.disconnect()
    await lost
    await assert.rejects(tv.launch('netflix'), /not connected/)

    let told = 0
    const other = await paired(open)
    other.onLost = () => {
        told += 1
    }
    other.close()
    await sleep(100)
    assert.equal(told, 0, 'closing it ourselves is no loss')
}))

test('ends what it waits for when the connection breaks', withTv({}, async({fake}) => {
    const client = new SsapClient({host: '127.0.0.1', ports: fake.ports})
    await client.open()
    const waiting = client.register({onPrompt: () => fake.disconnect()})
    await assert.rejects(waiting, /closed the connection/)
    client.close()
}))

test('installs and removes an app through Developer Mode', withTv({}, async({fake, open, store, folder}) => {
    const file = join(folder, 'my app.ipk')
    await writeFile(file, ipk('com.example.fresh'))
    fake.nextApp = 'com.example.fresh'
    const tv = await paired(open, {secret: 'A1B2C3'})
    const stages = []
    assert.deepEqual(await tv.install(file, {onStage: stage => stages.push(stage)}), {id: 'com.example.fresh'})
    assert.deepEqual(stages, ['pushing_app', 'installing_app', 'launching_app'])
    assert.equal(fake.front, 'com.example.fresh')
    assert.equal(fake.commands.at(-1), '/bin/rm -f /media/developer/temp/mercury.ipk')
    assert.match(store.read(fake.uuid, 'pem'), /^-----BEGIN RSA PRIVATE KEY-----\n(?!Proc-Type)/)
    assert.ok(fake.sshArguments.includes('StrictHostKeyChecking=accept-new'))
    assert.ok(!fake.sshArguments.includes('A1B2C3'))

    // The key is fetched once, until Developer Mode is set up anew on the TV.
    assert.equal(fake.keyFetches, 1)
    fake.renewDeveloperMode()
    await tv.uninstall('com.example.fresh')
    assert.equal(fake.keyFetches, 1)
    assert.ok(!fake.installed.has('com.example.fresh'))
    await assert.rejects(tv.uninstall('com.example.fresh'), /FAILED_REMOVE/)
    await assert.rejects(tv.uninstall('a\'; reboot'), /not the id of an app/)

    fake.installFailure = 'space'
    await assert.rejects(tv.install(file), /not enough free space/)
    assert.equal(fake.commands.at(-1), '/bin/rm -f /media/developer/temp/mercury.ipk')
}))

test('says what is missing before an app can be installed', async t => {
    const attempt = (settings, options = {}) => withTv(options, async({fake, open, folder}) => {
        const file = join(folder, 'app.ipk')
        await writeFile(file, ipk())
        const tv = await paired(open, settings)
        await assert.rejects(tv.install(file), error => {
            assert.equal(error.code, settings.expected)
            assert.ok(!error.message.includes('WRONG'))
            return true
        })
        assert.deepEqual(fake.uploads, [])
    })
    await t.test('no passphrase', attempt({expected: TV_ERRORS.SETUP_REQUIRED}))
    await t.test('a wrong one', attempt({secret: 'WRONG1', expected: TV_ERRORS.SETUP_REFUSED}))
    await t.test('Developer Mode off', attempt({secret: 'A1B2C3', expected: TV_ERRORS.DEVELOPER_MODE_OFF}, {developer: false}))
})

test('reads the app id from a package and refuses anything else', async() => {
    const folder = await mkdtemp(join(tmpdir(), 'lg-ipk-'))
    const read = async content => {
        const file = join(folder, 'app.ipk')
        await writeFile(file, content)
        return readIpk(file)
    }
    try {
        assert.deepEqual(await read(ipk('com.example.app')), {id: 'com.example.app', version: '1.2.3'})
        for (const wrong of [
            'PK', '', '!<arch>\n', ipk().subarray(0, 150), ipk('x', 'Version: 1\n'), ipk('x', 'Package: a\'b\n')
        ]) {
            await assert.rejects(read(wrong), {code: TV_ERRORS.INVALID_PACKAGE})
        }
    }
    finally {
        await rm(folder, {recursive: true, force: true})
    }
})

test('understands the installer whatever way its answers arrive', () => {
    const success = /installed|^success/i
    assert.equal(readOutcome(readAnswers('luna: hello\n{"returnValue":true}\n{"details":{"state":"insta'), success), undefined)
    assert.deepEqual(readOutcome(readAnswers('{"details":\n{"state":"installed"}\n}'), success), {})
    assert.deepEqual(readOutcome(readAnswers('{"details":{"state":"SUCCESS"}}'), success), {})
    assert.deepEqual(readOutcome(readAnswers('{"returnValue":false,"errorText":"not allowed"}'), success), {error: 'not allowed'})
    assert.deepEqual(readOutcome(readAnswers('{"details":{"state":"install failed"}}'), success), {error: 'install failed'})
})
