import assert from 'node:assert/strict'
import test from 'node:test'
import {startWebsocket} from './fakes/websocket.js'

test('an admin runs a command on every device, others only on the device they use', async t => {
    const {sent, emit} = await startWebsocket(t)
    const command = {command: 'getprop ro.build.version.sdk', timeout: 60_000}

    await emit('user@example.com', 'shell.command', 'free device', 'tx.1', command)
    assert.deepEqual(sent, [])

    await emit('admin@example.com', 'shell.command', 'free device', 'tx.2', command)
    assert.deepEqual(sent, ['free device'])
})
