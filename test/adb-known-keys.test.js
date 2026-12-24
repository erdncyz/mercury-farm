import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import {EventEmitter, once} from 'node:events'
import net from 'node:net'
import test from 'node:test'
import {Adb, Packet} from '@u4/adbkit'
import connect from '../lib/units/device/plugins/connect.js'
import {describeAdbKeys, readAdbKey, writeAdbKey} from '../lib/util/adb-key.js'
import {WireRouter} from '../lib/wire/router.js'
import {AdbKeySeenMessage} from '../lib/wire/wire.js'

// The public half of a key that `adb keygen` made for this test.
const FROM_ADB = [
    'QAAAAAH99aj//OxRt57o7ggP03cLW5yfvKQQme9xK7emdL+Rp6L+CAGzPm+sFHKUy/lNBhYhoRpUJaN/D5XYYEU5MQATjvEhxwtU',
    'AfKBr8CzIzJHSDJRhlc9EjXw2RHVLmPWkpvyF2Ts+6NlnwJtQdv3oHOFNwrlfqSYI4f9n4+8O0l6VzfzWIlGdVOCSa3GwpZnA5co',
    'ggvEPIdNeOdFriD2cXBnV6HrkZ7Nc7cIaH5vmujbaRiX74aesGsmuTRoaLGuBHD0lOXDodF1EeuW8rq6ahA2AJ0expXRxbCFYPHh',
    'HJq442HFQXAQTyGjQql6HNCiYQ2u9HCahhSijxk7Ejx67zfPnzbLPX5Ks+jhBG729V/9qz17/ZBd8MwynpvV5FzL72VoOsG1j59H',
    'My8jma4+21wSgYQIk9faza++c3qecubATDtAs/EzqEyly0GFTe3v7BUPpWSv0IPcUYBm7GDqS5UFOBOEHe14NblXi9skoiir9UGC',
    'lzkHAF+39bxWVi4pAboa60fUErjm8J80Io1ekkkAkLwpx5ZipFoH6r82fnSUk2o++Su/9GgWBiZQj24/zLoSbjZvz4ID9EOYdPs+',
    'qdvsVbWQzMo1Vv5RTNiN7sFgU/gcKfzJ2X+3XOUBFhSMyNsG9qOQfc7PensaKKi+skhST409qUW4GdduRUVYxyr+0EDVJAEAAQA='
].join('')

const [TOKEN, SIGNATURE, PUBLIC_KEY] = [1, 2, 3]
const SHA1_PREFIX = Buffer.from('3021300906052b0e03021a05000414', 'hex')

async function computer() {
    const {privateKey, publicKey} = crypto.generateKeyPairSync('rsa', {modulusLength: 2048})
    const modulus = Buffer.from(publicKey.export({format: 'jwk'}).n, 'base64url')
    const text = writeAdbKey({n: {toString: () => modulus.toString('hex'), bitLength: () => 2048}, e: 65537})
    const {fingerprint} = await readAdbKey(text)
    const sign = token => crypto.privateEncrypt(privateKey, Buffer.concat([SHA1_PREFIX, token]))
    return {fingerprint, publicKey: text, sign}
}

/** Does what adb does: signs the token, and sends the key itself when that is not enough. */
async function adbConnect(port, {sign, publicKey}) {
    const socket = net.connect(port, '127.0.0.1')
    let received = Buffer.alloc(0)
    let signed = false
    let refusedFirst = false
    let open = false
    socket.write(Packet.assemble(Packet.A_CNXN, 0x01000000, 4096, Buffer.from('host::\0')))
    socket.on('data', data => {
        received = Buffer.concat([received, data])
        while (received.length >= 24 && received.length >= 24 + received.readUInt32LE(12)) {
            const end = 24 + received.readUInt32LE(12)
            const [command, type, payload] = [received.readUInt32LE(0), received.readUInt32LE(4), received.subarray(24, end)]
            received = received.subarray(end)
            if (command === Packet.A_CNXN) {
                open = true
                socket.end()
            }
            else if (type === TOKEN && !signed) {
                signed = true
                socket.write(Packet.assemble(Packet.A_AUTH, SIGNATURE, 0, sign(payload)))
            }
            else {
                refusedFirst = true
                socket.write(Packet.assemble(Packet.A_AUTH, PUBLIC_KEY, 0, Buffer.from(`${publicKey} tester@mac\0`)))
            }
        }
    })
    await once(socket, 'close')
    return {open, refusedFirst}
}

const freePort = async() => {
    const server = net.createServer().listen(0, '127.0.0.1')
    await once(server, 'listening')
    const {port} = server.address()
    server.close()
    await once(server, 'close')
    return port
}

async function device(t, options = {}) {
    const adb = Adb.createClient()
    adb.getDevice = () => ({getProperties: async() => ({})})
    const group = Object.assign(new EventEmitter(), {get: async() => ({group: 'reserved'}), keepalive() {}})
    const connector = {init({handlers}) { this.handlers = handlers }, stop() {}}
    const sent = []
    const connectPort = await freePort()
    await connect.invoke({serial: 'android', connectPort, trustedAdbKeys: '', ...options}, adb, new WireRouter(),
        {send: ([, message]) => sent.push(message)}, group, {channel: 'solo'}, () => 'farm', connector, {}, null)
    await connector.handlers.start()
    t.after(() => connector.handlers.stop())

    const seen = () => sent.flatMap(data => {
        const keys = []
        new WireRouter().on(AdbKeySeenMessage, (channel, message) => keys.push(message)).handler()('channel', data)
        return keys
    })
    return {group, seen, connect: who => adbConnect(connectPort, who)}
}

test('a key that a connection gave in numbers becomes the text of adbkey.pub again', async() => {
    const key = await readAdbKey(`${FROM_ADB} tester@mac\n`)
    assert.equal(key.publicKey, FROM_ADB)
    assert.equal(key.comment, 'tester@mac')
    assert.equal(writeAdbKey(await Adb.util.parsePublicKey(FROM_ADB)), FROM_ADB)
    await assert.rejects(readAdbKey('not a key'))
})

test('a device hears the fingerprints of all keys, and the keys as far as they are known', () => {
    assert.deepEqual(describeAdbKeys([{fingerprint: 'aa', publicKey: 'QQ'}, {fingerprint: 'bb'}]),
        {keys: ['aa', 'bb'], publicKeys: ['QQ']})
    assert.deepEqual(describeAdbKeys(undefined), {keys: [], publicKeys: []})
})

test('adb connect opens the device at once with a key that the farm has', async t => {
    const [mine, other] = await Promise.all([computer(), computer()])
    const {group, seen, connect: connectFrom} = await device(t)
    group.emit('join', {}, [mine.fingerprint], ['damaged', mine.publicKey])
    await new Promise(setImmediate)

    assert.deepEqual(await connectFrom(mine), {open: true, refusedFirst: false})
    assert.deepEqual(await connectFrom(other), {open: false, refusedFirst: true})
    assert.deepEqual(seen(), [])
})

test('a key of which only the fingerprint is known is asked for once', async t => {
    const mine = await computer()
    const {group, seen, connect: connectFrom} = await device(t)
    group.emit('join', {}, [mine.fingerprint], [])

    assert.deepEqual(await connectFrom(mine), {open: true, refusedFirst: true})
    assert.deepEqual(await connectFrom(mine), {open: true, refusedFirst: false})
    assert.deepEqual(seen().map(({fingerprint, publicKey}) => ({fingerprint, publicKey})),
        [{fingerprint: mine.fingerprint, publicKey: mine.publicKey}])
})

test('a known key opens nothing once its user has left the device', async t => {
    const [mine, next] = await Promise.all([computer(), computer()])
    const {group, connect: connectFrom} = await device(t)
    group.emit('join', {}, [mine.fingerprint], [mine.publicKey])
    await new Promise(setImmediate)
    assert.equal((await connectFrom(mine)).open, true)

    group.emit('leave')
    assert.deepEqual(await connectFrom(mine), {open: false, refusedFirst: true})
    group.emit('join', {}, [next.fingerprint], [next.publicKey])
    await new Promise(setImmediate)
    assert.deepEqual(await connectFrom(mine), {open: false, refusedFirst: true})
    assert.deepEqual(await connectFrom(next), {open: true, refusedFirst: false})
})

test("Mercury's own key is known while a device is reserved, and never stored for a user", async t => {
    const host = await computer()
    const {group, seen, connect: connectFrom} = await device(t, {trustedAdbKeys: host.fingerprint})
    group.emit('join', {}, ['somebody'], [])
    assert.deepEqual(await connectFrom(host), {open: true, refusedFirst: true})
    assert.deepEqual(await connectFrom(host), {open: true, refusedFirst: false})
    assert.deepEqual(seen(), [])
    group.emit('leave')
    assert.equal((await connectFrom(host)).open, false)
})
