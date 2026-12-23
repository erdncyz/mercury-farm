import test from 'node:test'
import assert from 'node:assert/strict'
import EventEmitter from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import soloPlugin from '../lib/units/base-device/plugins/solo.js'
import lifecycle from '../lib/util/lifecycle.js'

async function makeSolo() {
    const sent = []
    const solo = await soloPlugin.invoke({serial: 'TEST'}, {subscribe() {}}, {send: message => sent.push(message)})
    return {solo, sent}
}

// The ready message resets the owner, so it must not follow a user who came back first.
test('the ready message waits for a user who rejoined during startup', {timeout: 15000}, async(t) => {
    const owned = Object.assign(new EventEmitter(), {currentGroup: {email: 'test@example.com'}})
    const ending = Object.assign(new EventEmitter(), {currentGroup: {email: 'test@example.com'}})
    const free = Object.assign(new EventEmitter(), {currentGroup: null})
    const workers = await Promise.all([owned, ending, free, undefined].map(async(group) => {
        const worker = await makeSolo()
        worker.held = 0
        worker.solo.poke(group, () => {
            worker.held += 1
        })
        return worker
    }))
    await delay(5200)
    assert.deepEqual(workers.map(({sent}) => sent.length), [0, 0, 1, 1])
    assert.deepEqual(workers.map(({held}) => held), [1, 1, 0, 0])

    owned.emit('leave')
    owned.emit('leave')
    assert.equal(workers[0].sent.length, 1)

    t.after(() => {
        lifecycle.ending = false
    })
    lifecycle.ending = true
    ending.emit('leave')
    assert.equal(workers[1].sent.length, 0)
})
