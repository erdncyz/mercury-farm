import assert from 'node:assert/strict'
import {PassThrough} from 'node:stream'
import test from 'node:test'
import {Packet, Socket} from '@u4/adbkit'
import {guardAdbSocket} from '../lib/units/device/support/adb-socket-guard.js'

function remoteClient() {
    const conn = new PassThrough()
    conn.setNoDelay = () => {}
    return new Socket({}, 'serial', conn, {auth: async() => {
        throw new Error('key not registered')
    }})
}

// AUTH_RSAPUBLICKEY before a signature makes adbkit's async auth handler throw AuthError.
const publicKeyPacket = {command: Packet.A_AUTH, arg0: 3, arg1: 0, data: Buffer.from('key')}

test('a rejected remote ADB key closes that connection instead of rejecting', async() => {
    guardAdbSocket()
    const socket = remoteClient()
    const errors = []
    socket.on('error', error => errors.push(error))

    assert.equal(await socket._handle(publicKeyPacket), false)
    assert.equal(socket.ended, true)
    assert.deepEqual(errors, [])
})

test('other handler failures are reported as socket errors', async() => {
    class FailingSocket extends Socket {
        async _handleConnectionPacket() {
            throw new Error('token failed')
        }
    }
    guardAdbSocket(FailingSocket)
    const socket = new FailingSocket({}, 'serial', Object.assign(new PassThrough(), {setNoDelay() {}}), {})
    const errors = []
    socket.on('error', error => errors.push(error.message))

    assert.equal(await socket._handle({command: Packet.A_CNXN, arg0: 0, arg1: 0}), false)
    assert.deepEqual(errors, ['token failed'])
    assert.equal(socket.ended, true)
})
