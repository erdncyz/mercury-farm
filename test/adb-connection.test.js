import assert from 'node:assert/strict'
import {once} from 'node:events'
import net from 'node:net'
import test from 'node:test'
import {connectToAdb, freePortAtEnd} from '../lib/util/adb-connection.js'
import {openFirst} from '../lib/util/connection.js'

async function serve(t, onConnection) {
    const server = net.createServer({allowHalfOpen: true}, onConnection)
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    return {host: '127.0.0.1', port: server.address().port}
}

// How the other side of a connection ends: with a reset or with the usual goodbye
const farewell = socket => new Promise(resolve => {
    socket.on('error', err => resolve(err.code))
    socket.on('end', () => resolve('end'))
    socket.resume()
})

test('a connection that the ADB server ends is reset, after all of its data', {timeout: 5000}, async t => {
    const answer = Buffer.alloc(3_000_000, 'mercury')
    let said
    const address = await serve(t, socket => {
        said = farewell(socket)
        socket.end(answer)
    })

    const socket = await connectToAdb(address)
    const received = []
    for await (const chunk of socket) {
        received.push(chunk)
    }
    assert.ok(Buffer.concat(received).equals(answer))
    assert.equal(await said, 'ECONNRESET')
})

test('a connection that ends here first is not reset, and loses nothing that was sent', {timeout: 5000}, async t => {
    const sent = Buffer.alloc(3_000_000, 'mercury')
    let received = 0
    const {promise: said, resolve} = Promise.withResolvers()
    const address = await serve(t, socket => {
        socket.on('data', chunk => { received += chunk.length })
        farewell(socket).then(how => {
            socket.end()
            resolve(how)
        })
    })

    const socket = await connectToAdb(address)
    socket.resume()
    socket.end(sent)
    await once(socket, 'close')
    assert.equal(await said, 'end')
    assert.equal(received, sent.length)
})

test('a connection that hangs does not hold up the command', {timeout: 5000}, async() => {
    const hanging = Promise.withResolvers()
    const attempts = [() => hanging.promise, async() => 'second']
    const closed = []

    assert.equal(await openFirst(() => attempts.shift()(), late => closed.push(late), {patience: 5}), 'second')
    assert.deepEqual(closed, [])

    hanging.resolve('first')
    await new Promise(setImmediate)
    assert.deepEqual(closed, ['first'])
})

test('a slow answer is waited for, with a limited number of connections', {timeout: 5000}, async() => {
    const slow = Promise.withResolvers()
    let opened = 0
    setTimeout(() => slow.resolve('slow'), 60)

    assert.equal(await openFirst(() => {
        opened++
        return slow.promise
    }, () => {}, {patience: 5, most: 3}), 'slow')
    assert.equal(opened, 3)
})

test('an ADB server that is not there fails at once', {timeout: 5000}, async() => {
    const server = net.createServer().listen(0, '127.0.0.1')
    await once(server, 'listening')
    const {port} = server.address()
    server.close()
    await once(server, 'close')

    await assert.rejects(connectToAdb({host: '127.0.0.1', port}), /ECONNREFUSED/)
})

test('a socket can be reset only once', () => {
    const socket = new net.Socket()
    let resets = 0
    socket.resetAndDestroy = () => resets++
    freePortAtEnd(socket)
    socket.emit('end')
    socket.emit('end')
    assert.equal(resets, 1)
})
