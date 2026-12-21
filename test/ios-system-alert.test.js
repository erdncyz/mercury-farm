import assert from 'node:assert/strict'
import test from 'node:test'
import {SystemAlerts} from '../lib/units/ios-device/plugins/native/system-alert.js'

const PROMPT = '“Hava Durumu”, konumunuzu kullanabilsin mi?\nYerel hava durumunu göstermek için konumunuz kullanılır.'
const BUTTONS = ['Bir Kez İzin Ver', 'Uygulamayı Kullanırken İzin Ver', 'İzin Verme']

// A WebDriverAgent that shows the given alerts one after another.
function fakeWda(alerts) {
    const calls = []
    const queue = [...alerts]
    const reply = (status, value, extra = {}) => ({
        ok: status < 400,
        json: async() => ({value, ...extra})
    })
    const fetch = async(url, init = {}) => {
        const path = new URL(url).pathname
        const method = init.method || 'GET'
        calls.push(`${method} ${path}${init.body ? ' ' + init.body : ''}`)
        const current = queue[0]
        if (method === 'POST' && path === '/session') {
            return reply(200, {capabilities: {}}, {sessionId: 'S1'})
        }
        if (path === '/alert/text') {
            return current ? reply(200, current.text) : reply(404, {error: 'no such alert', message: 'An attempt was made to operate on a modal dialog when one was not open'})
        }
        if (path === '/session/S1/wda/alert/buttons') {
            return current ? reply(200, current.buttons) : reply(404, {error: 'no such alert'})
        }
        if (path === '/session/S1/alert/accept') {
            queue.shift()
            return reply(200, null)
        }
        if (method === 'DELETE') {
            return reply(200, null)
        }
        return reply(404, {error: 'unknown command'})
    }
    return {fetch, calls}
}

function fakeRunner() {
    const runner = {
        baseUrl: 'http://127.0.0.1:28100',
        active: null,
        starts: 0,
        stops: 0,
        async start() {
            runner.starts++
            runner.active = {}
        },
        async stop() {
            runner.stops++
            runner.active = null
        }
    }
    return runner
}

test('reports no alert and gives WebDriverAgent back at once', async() => {
    const runner = fakeRunner()
    const wda = fakeWda([])
    const states = []
    const alerts = new SystemAlerts(runner, {fetch: wda.fetch, onChange: state => states.push(state.state)})

    const result = await alerts.check()

    assert.deepEqual(result, {state: 'none'})
    assert.deepEqual(states, ['checking', 'none'])
    assert.equal(runner.starts, 1)
    assert.equal(runner.stops, 1)
})

test('shows an open alert with its buttons and keeps WDA until it is answered', async() => {
    const runner = fakeRunner()
    const wda = fakeWda([{text: PROMPT, buttons: BUTTONS}])
    const alerts = new SystemAlerts(runner, {fetch: wda.fetch, settleMs: 0})

    const open = await alerts.check()

    assert.equal(open.state, 'open')
    assert.equal(open.text, PROMPT.trim())
    assert.deepEqual(open.buttons, BUTTONS)
    assert.equal(runner.stops, 0)

    const after = await alerts.press('Bir Kez İzin Ver')

    assert.deepEqual(after, {state: 'none'})
    assert.ok(wda.calls.includes('POST /session/S1/alert/accept {"name":"Bir Kez İzin Ver"}'))
    assert.ok(wda.calls.includes('DELETE /session/S1'))
    assert.equal(runner.stops, 1)
})

test('lists each button once', async() => {
    const runner = fakeRunner()
    const listed = ['Tam Konum: Açık', 'Tam Konum: Açık', ...BUTTONS]
    const alerts = new SystemAlerts(runner, {fetch: fakeWda([{text: PROMPT, buttons: listed}]).fetch})

    const open = await alerts.check()

    assert.deepEqual(open.buttons, ['Tam Konum: Açık', ...BUTTONS])
    await alerts.reset()
})

test('moves on to the next prompt when one follows another', async() => {
    const runner = fakeRunner()
    const next = {text: '“TOD” would like to send you notifications', buttons: ['Allow', 'Don’t Allow']}
    const wda = fakeWda([{text: PROMPT, buttons: BUTTONS}, next])
    const alerts = new SystemAlerts(runner, {fetch: wda.fetch, settleMs: 0})

    await alerts.check()
    const after = await alerts.press('İzin Verme')

    assert.equal(after.state, 'open')
    assert.equal(after.text, next.text)
    assert.equal(runner.stops, 0)
    await alerts.reset()
    assert.equal(runner.stops, 1)
})

test('refuses a button the alert does not have', async() => {
    const runner = fakeRunner()
    const wda = fakeWda([{text: PROMPT, buttons: BUTTONS}])
    const alerts = new SystemAlerts(runner, {fetch: wda.fetch, settleMs: 0})

    await alerts.check()

    await assert.rejects(alerts.press('Delete all'), /Unknown alert button/)
    assert.ok(!wda.calls.some(call => call.includes('/alert/accept')))
    await alerts.reset()
})

test('leaves a WebDriverAgent that Inspector already runs alone', async() => {
    const runner = fakeRunner()
    runner.active = {}
    const wda = fakeWda([])
    const alerts = new SystemAlerts(runner, {fetch: wda.fetch})

    await alerts.check()

    assert.equal(runner.stops, 0)
})

test('reports a failed start and does not keep WDA', async() => {
    const runner = fakeRunner()
    runner.start = async() => {
        runner.active = {}
        throw new Error('WDA startup timeout')
    }
    const alerts = new SystemAlerts(runner, {fetch: fakeWda([]).fetch})

    const result = await alerts.check()

    assert.deepEqual(result, {state: 'error', message: 'WDA startup timeout'})
})

test('hands input back when nobody answers the alert', async() => {
    const runner = fakeRunner()
    const states = []
    const alerts = new SystemAlerts(runner, {
        fetch: fakeWda([{text: PROMPT, buttons: BUTTONS}]).fetch,
        holdMs: 10,
        onChange: state => states.push(state.state)
    })

    await alerts.check()
    await new Promise(resolve => setTimeout(resolve, 40))
    await alerts.tail

    assert.deepEqual(states, ['checking', 'open', 'none'])
    assert.equal(runner.stops, 1)
})
