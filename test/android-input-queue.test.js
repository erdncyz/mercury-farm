import assert from 'node:assert/strict'
import {PassThrough} from 'node:stream'
import test from 'node:test'
import serviceResource from '../lib/units/device/resources/service.js'
import {setTimeout as delay} from 'node:timers/promises'
import {createInputQueue} from '../lib/units/device/plugins/util/input-queue.js'

// A text field that takes text only when its command is done, as Android does.
const createField = (commandMs = 5) => {
    const field = {value: '', commands: [], running: 0, atOnce: 0}
    field.queue = createInputQueue(async text => {
        field.commands.push(text)
        field.atOnce = Math.max(field.atOnce, ++field.running)
        await delay(commandMs)
        field.value += text
        field.running--
    })
    field.backspace = () => field.queue.key(() => {
        field.value = field.value.slice(0, -1)
    })
    return field
}

test('letters typed fast arrive in order, one command at a time, together where they waited', async() => {
    const field = createField()
    await Promise.all([...'Oda 12'].map(letter => field.queue.type(letter)))
    assert.equal(field.value, 'Oda 12')
    assert.equal(field.atOnce, 1)
    assert.deepEqual(field.commands, ['Oda 12'])

    const first = field.queue.type(' ')
    await delay(1)
    await Promise.all([first, ...[...'Salon'].map(letter => field.queue.type(letter))])
    assert.equal(field.value, 'Oda 12 Salon')
    assert.deepEqual(field.commands.slice(1), [' ', 'Salon'])
})

test('a key neither overtakes the text before it nor is overtaken by the text after it', async() => {
    const field = createField()
    for (const key of 'x<<AB<CD<efg<<h') {
        if (key === '<') {
            field.backspace()
        }
        else {
            field.queue.type(key)
        }
    }
    await field.queue.key(() => {})
    assert.equal(field.value, 'ACeh')
})

test('a key waits for the field only right after text', async() => {
    const field = createField()
    const timed = async action => {
        const start = performance.now()
        await action()
        return performance.now() - start
    }
    assert.ok(await timed(field.backspace) < 80, 'no text before it')
    await field.queue.type('a')
    assert.ok(await timed(field.backspace) >= 90, 'right after text')
    assert.ok(await timed(field.backspace) < 80, 'the next one follows at once')
    await field.queue.type('b')
    await delay(120)
    assert.ok(await timed(field.backspace) < 80, 'the field already has the text')
    assert.equal(field.value, '')
})

test('a failed command is reported and does not stop what follows', async() => {
    let broken = true
    const sent = []
    const queue = createInputQueue(async text => {
        if (broken) {
            throw new Error('device offline')
        }
        sent.push(text)
    })
    await assert.rejects(queue.type('lost'), /device offline/)
    broken = false
    await assert.rejects(queue.key(() => Promise.reject(new Error('unknown key'))), /unknown key/)
    await queue.type('kept')
    assert.deepEqual(sent, ['kept'])
})

const KEYBOARD = 'jp.co.cyberagent.stf/.ADBKeyBoardService'

/** Prepares a device whose shell answers the keyboard commands with these texts, one after the other. */
const prepare = async answers => {
    const commands = []
    const shell = async command => {
        const text = String(command)
        const out = new PassThrough()
        if (text.startsWith('ime ')) {
            commands.push(text)
        }
        out.end(text.startsWith('pm,path') ? 'package:/data/app/stf/base.apk\n' :
            text.includes('--version') ? '3.0.0\n' :
                text.startsWith('ime ') ? answers[commands.length - 1] : '')
        return out
    }
    const resource = await serviceResource.invoke({serial: 'phone'}, {getDevice: () => ({shell})})
    return {resource, commands}
}

test('the keyboard that types is enabled and chosen in one call, so that the order is certain', async() => {
    const {resource, commands} = await prepare([`Input method ${KEYBOARD} selected for user #0\n${KEYBOARD}\n`, KEYBOARD])
    assert.equal(commands.length, 1)
    assert.match(commands[0], new RegExp(`^ime enable ${KEYBOARD}; .*ime set ${KEYBOARD}; `))
    await resource.selectKeyboard()
    assert.equal(commands.length, 2, 'the next user gets it back when another one was chosen')
})

test('the keyboard is also shown on a device with a hardware keyboard, or it would never hear the text', async() => {
    const {commands} = await prepare([`${KEYBOARD}\n`])
    assert.match(commands[0], new RegExp(`; settings put secure show_ime_with_hard_keyboard 1; ime set ${KEYBOARD}; `))
})

test('a keyboard that Android does not know yet right after its installation is chosen a moment later', async() => {
    const other = 'com.google.android.inputmethod.latin/com.android.inputmethod.latin.LatinIME'
    const {resource, commands} = await prepare([`${KEYBOARD}\n`, `Unknown input method ${KEYBOARD}\n${other}\n`, `${KEYBOARD}\r\n`])
    await resource.selectKeyboard()
    assert.equal(commands.length, 3)
})
