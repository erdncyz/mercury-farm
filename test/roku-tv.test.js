import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {mkdtemp, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {setTimeout as sleep} from 'node:timers/promises'
import {promisify} from 'node:util'
import {RokuTv} from '../lib/units/tv-device/drivers/roku.js'
import {readElements} from '../lib/units/tv-device/support/ecp.js'
import {canRestart, readMessages} from '../lib/units/tv-device/support/roku-developer.js'
import {TvInput} from '../lib/units/tv-device/support/input.js'
import {TV_ERRORS} from '../lib/units/tv-device/support/tv-error.js'
import {startFakeRoku} from './fakes/roku.js'

const until = async check => {
    for (let tries = 0; !check(); tries++) {
        assert.ok(tries < 200, `Never happened: ${check}`)
        await sleep(10)
    }
}

const withRoku = (options, run) => async() => {
    const fake = await startFakeRoku(options)
    const folder = await mkdtemp(join(tmpdir(), 'roku-'))
    const open = async(settings = {}) => {
        const tv = new RokuTv({host: '127.0.0.1', secret: 'secret', ports: fake.ports, ...settings})
        await tv.open()
        await tv.connect()
        return tv
    }
    const app = async(content = 'PK app 1') => {
        const path = join(folder, 'app.zip')
        await writeFile(path, content)
        return path
    }
    try {
        await run({fake, open, app})
    }
    finally {
        fake.stop()
        await rm(folder, {recursive: true, force: true})
    }
}

test('tells which Roku it is', withRoku({}, async({open}) => {
    assert.deepEqual((await open()).identity, {
        serial: 'X004000AAAAA', platform: 'Roku', manufacturer: 'Roku', model: '4802X', marketName: 'Roku Ultra',
        product: 'Test <room> & lab', version: '15.1.4', macAddress: 'aa:bb:cc:00:00:02', width: 1920, height: 1080
    })
}))

test('reads the short XML answers', () => {
    assert.deepEqual(readElements('<?xml version="1.0"?><active-app>\n<app id="12" type="appl">A &amp; B &#x2014; &#39;C&#39;</app>\n' +
        '<screensaver id="55"/></active-app>'), [
        {name: 'app', attributes: {id: '12', type: 'appl'}, text: 'A & B — \'C\''},
        {name: 'screensaver', attributes: {id: '55'}, text: ''}
    ])
    assert.deepEqual(readElements('<html>busy'), [])
})

test('presses keys and types letters in order', withRoku({}, async({fake, open}) => {
    const input = new TvInput(await open())
    await assert.rejects(input.press('app_switch'), /no "app_switch" button/)
    input.press('dpad_down')
    input.press('enter')
    input.type('é')
    input.type('/ +')
    input.press('del')
    input.type('?')
    await input.press('enter')
    // Select chooses, but after typing Enter confirms the text.
    assert.deepEqual(fake.presses, ['Down', 'Select', 'Lit_é', 'Lit_/', 'Lit_ ', 'Lit_+', 'Backspace', 'Lit_?', 'Enter'])
    await input.press('enter')
    assert.equal(fake.presses.at(-1), 'Select')
}))

test('names the setting to change when a Roku takes no commands', async t => {
    await t.test('limited', withRoku({access: 'limited'}, async({open}) => {
        const tv = await open()
        assert.match(tv.notice, /Control by mobile apps/)
        await assert.rejects(tv.key('home'), {code: TV_ERRORS.CONTROL_REFUSED, message: /Network access/})
    }))
    await t.test('disabled', withRoku({access: 'disabled'}, async({open}) => {
        await assert.rejects(open(), {code: TV_ERRORS.CONTROL_REFUSED})
    }))
})

test('lists, starts and leaves apps', withRoku({}, async({fake, open}) => {
    const tv = await open()
    assert.deepEqual(await tv.apps(), [
        {id: '12', name: 'Netflix', version: '5.1.98'}, {id: '13', name: 'Prime Video & More', version: '5.1.98'}
    ])
    await tv.launch('12')
    assert.equal(fake.front, '12')
    await tv.closeApp()
    assert.equal(fake.front, '')
    await tv.openLink('12?contentId=80057281&mediaType=movie')
    assert.deepEqual(fake.launches, ['12', '12?contentId=80057281&mediaType=movie'])
    for (const link of ['https://example.com', '12 34', '../keypress/Home', '']) {
        await assert.rejects(tv.openLink(link), /no web browser/)
    }
    await assert.rejects(tv.launch('999'), /HTTP 404/)

    fake.power = 'DisplayOff'
    await tv.begin()
    assert.equal(fake.power, 'PowerOn')
    fake.serial = 'ANOTHER'
    await assert.rejects(tv.begin(), /Another Roku/)
}))

test('installs, pictures and removes the app under test', withRoku({}, async({fake, open, app}) => {
    const tv = await open()
    assert.deepEqual(await tv.picture(), {missing: 'app', app: ''})
    assert.equal(fake.pictures, 0)

    const stages = []
    assert.deepEqual(await tv.install(await app(), {onStage: stage => stages.push(stage)}), {id: 'dev'})
    assert.deepEqual(stages, ['installing_app'])
    assert.equal(fake.front, 'dev')
    assert.deepEqual(await tv.picture(), {image: fake.picture})
    assert.deepEqual(await tv.picture(), {image: fake.picture})
    // One login serves them all.
    assert.equal(fake.logins, 1)

    // The Roku does not start an app that it had already.
    await tv.end()
    await tv.install(await app())
    assert.deepEqual(fake.launches, ['dev'])

    await tv.end()
    await tv.install(await app('PK app 2'), {launch: false})
    assert.equal(fake.front, '')

    fake.nothingToReplace = true
    await tv.install(await app('PK app 3'))
    assert.equal(fake.front, 'dev')
    await assert.rejects(tv.install(await app('not a zip')), /Invalid or corrupt zip/)

    await assert.rejects(tv.uninstall('12'), {code: TV_ERRORS.INVALID_PACKAGE})
    await tv.uninstall('dev')
    await assert.rejects(tv.uninstall('dev'), /Delete Failed/)

    await tv.reboot()
    assert.equal(fake.restarts, 1)
}))

test('says why there is no picture', async t => {
    await t.test('no password', withRoku({}, async({open, app}) => {
        const tv = await open({secret: undefined})
        assert.deepEqual(await tv.picture(), {missing: 'setup', app: ''})
        await assert.rejects(tv.install(await app()), {code: TV_ERRORS.SETUP_REQUIRED})
    }))
    await t.test('a wrong one', withRoku({}, async({fake, open}) => {
        const tv = await open({secret: 'guess'})
        fake.installed.set('dev', 'App')
        fake.front = 'dev'
        const refused = {missing: 'password', app: 'App'}
        assert.deepEqual(await tv.picture(), refused)

        // The Roku is not asked with the same wrong password for every picture.
        const {logins} = fake
        assert.deepEqual(await tv.picture(), refused)
        assert.equal(fake.logins, logins)

        // Whoever opens the device after changing the password sees the picture right away.
        fake.password = 'guess'
        await tv.begin()
        assert.deepEqual(await tv.picture(), {image: fake.picture})
    }))
    await t.test('developer mode off', withRoku({developer: false}, async({fake, open}) => {
        const tv = await open()
        fake.installed.set('dev', 'App')
        fake.front = 'dev'
        assert.deepEqual(await tv.picture(), {missing: 'developer', app: 'App'})
    }))
    await t.test('standby, which any button ends', withRoku({}, async({fake, open}) => {
        const tv = await open()
        await tv.key('power')
        fake.power = 'Ready'
        assert.deepEqual(await tv.picture(), {missing: 'standby'})

        assert.equal(tv.key('app_switch'), false)
        await tv.key('dpad_down')
        await tv.key('dpad_down')
        assert.deepEqual(fake.presses, ['Power', 'PowerOn', 'Down'])
        assert.deepEqual(await tv.picture(), {missing: 'app', app: ''})
    }))
})

test('logs in again when the Roku forgot the login', withRoku({}, async({fake, open, app}) => {
    const tv = await open()
    await tv.install(await app())
    // Somebody else opens the page, which starts a new login there.
    const url = `http://127.0.0.1:${fake.ports.developer}/plugin_install`
    const {stdout} = await promisify(execFile)('curl', ['-s', '-o', '/dev/null', '-w', '%{http_code}', '--digest', '-u', 'rokudev:secret', url])
    assert.equal(stdout, '200', 'the fake checks logins the way another client understands them')
    assert.deepEqual(await tv.picture(), {image: fake.picture})
}))

test('follows the output of the app', withRoku({}, async({fake, open}) => {
    const tv = await open()
    const lines = []
    let ended = 0
    const stop = tv.openLog(line => lines.push(line), () => {
        ended += 1
    })
    await until(() => fake.readers())
    fake.print('BRIGHTSCRIPT: hello')
    fake.print('second')
    await until(() => lines.length === 2)
    assert.deepEqual(lines, ['BRIGHTSCRIPT: hello', 'second'])
    stop()
    await sleep(50)
    assert.equal(ended, 0)

    const problem = await new Promise(resolve => {
        new RokuTv({host: '127.0.0.1', ports: {...fake.ports, log: 9}}).openLog(() => {}, resolve)
    })
    assert.equal(problem.code, 'ECONNREFUSED')
}))

test('reads the messages of the developer page in both of its forms', () => {
    assert.deepEqual(readMessages(
        'Shell.create(\'Roku.Message\').trigger(\'Set message type\', \'error\').trigger(\'Set message content\', \'Install Failure: Compilation Failed.\')'
    ), [{type: 'error', text: 'Install Failure: Compilation Failed.'}])
    assert.deepEqual(readMessages(
        'var params = JSON.parse(\'{"messages":[{"text":"Install Failure: bad \\\\"manifest\\\\"","text_type":"text","type":"error"},' +
        '{"text":"<b>x</b>","text_type":"html","type":"info"}],"packages":[]}\');'
    ), [{type: 'error', text: 'Install Failure: bad "manifest"'}])
    assert.deepEqual(readMessages('<html>nothing</html>'), [])
})

test('knows which software can be restarted from its developer page', () => {
    assert.deepEqual(['15.0.4', '15.1.0', '16.0', '15.0.3', '14.6.4', '9.4', ''].map(canRestart), [true, true, true, false, false, false, false])
})
