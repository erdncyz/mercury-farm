import assert from 'node:assert/strict'
import {createHash, randomBytes} from 'node:crypto'
import {EventEmitter, once} from 'node:events'
import net from 'node:net'
import {duplexPair, PassThrough} from 'node:stream'
import {buffer} from 'node:stream/consumers'
import {setTimeout as delay} from 'node:timers/promises'
import test from 'node:test'
import forward, {failure} from '../lib/units/device/plugins/forward/index.js'
import ForwardManager from '../lib/units/device/plugins/forward/util/manager.js'
import BlockReader from '../lib/units/device/plugins/forward/util/reader.js'
import {ownServices} from '../lib/units/device/plugins/forward/util/target.js'
import BlockWriter from '../lib/units/device/plugins/forward/util/writer.js'
import targetHost from '../lib/units/websocket/util/target-host.js'
import {Any} from '../lib/wire/google/protobuf/any.js'
import {WireRouter} from '../lib/wire/router.js'
import wireutil from '../lib/wire/util.js'
import {
    Envelope, ForwardCreateMessage, ForwardRemoveMessage, ForwardTestMessage, ReverseForwardsEvent, TransactionDoneMessage
} from '../lib/wire/wire.js'
import {freePort} from './fakes/ports.js'

const md5 = data => createHash('md5').update(data).digest('hex')

const listen = async(t, onConnection, port = 0) => {
    const connections = new Set()
    const server = net.createServer({allowHalfOpen: true}, socket => {
        connections.add(socket)
        socket.on('error', () => {})
        onConnection(socket)
    })
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => {
        server.close()
        connections.forEach(socket => socket.destroy())
    })
    return server
}

/** What the page sends for a port of the device, with the device port as the id. */
const to = (devicePort, targetPort) => [String(devicePort), {devicePort, targetHost: '127.0.0.1', targetPort}]

/** Opens a connection the way an app on the device does. */
const connect = port => net.connect({host: '127.0.0.1', port, allowHalfOpen: true}).on('error', () => {})

const readLine = async stream => {
    let line = ''
    for (;;) {
        const byte = stream.read(1)
        if (!byte) {
            await once(stream, 'readable')
        }
        else if (byte.toString() === '\n') {
            return line
        }
        else {
            line += byte
        }
    }
}

/** A device that speaks like vendor/MercuryForward. This computer's own ports stand in for those of the device. */
const fakeDevice = () => {
    const ports = new Map()
    const waiting = new Map()
    const connections = []
    let number = 0

    const listenOn = (port, peer) => {
        ports.get(port)?.close()
        const server = net.createServer({allowHalfOpen: true, pauseOnConnect: true}, app => {
            app.on('error', () => {})
            waiting.set(++number, app)
            peer.write(`open ${number}\n`)
        })
        ports.set(port, server)
        server.once('error', err => peer.end(`error ${err.message}\n`))
        server.listen(port, '127.0.0.1', () => peer.write('ok\n'))
        peer.once('close', () => server.close())
    }
    const take = async(app, peer) => {
        let complete = false
        const onEnd = () => complete || app.resetAndDestroy()
        if (peer.destroyed) {
            onEnd()
            return
        }
        peer.once('close', onEnd)
        const fromApp = app.pipe(new BlockWriter())
        fromApp.pipe(peer, {end: false})
        await device.reading
        const toApp = peer.pipe(new BlockReader())
        toApp.pipe(app)
        await Promise.all([once(fromApp, 'end'), once(toApp, 'end')]).then(() => {
            complete = true
            peer.end()
        }, onEnd)
    }

    const device = {
        started: [],
        // Until this is done, the device does not read what an app is to get.
        reading: Promise.resolve(),
        push: async() => ({waitForEnd: async() => {}}),
        shell: async command => {
            const output = new PassThrough()
            output.once('close', () => connections.forEach(connection => connection.destroy()))
            device.started.push({command, output})
            output.write('ready\n')
            return output
        },
        openLocal: async() => {
            const [connection, peer] = duplexPair()
            connection.once('close', () => peer.destroy())
            peer.on('error', () => {})
            connections.push(connection)
            readLine(peer).then(line => {
                const [request, argument] = line.split(' ')
                return request === 'take' ? take(waiting.get(Number(argument)), peer) : listenOn(argument, peer)
            })
            return connection
        }
    }
    return device
}

const setUp = t => {
    const device = fakeDevice()
    const manager = new ForwardManager(device)
    t.after(() => manager.removeAll())
    return {device, manager, ports: () => manager.listAll().map(({devicePort, targetPort}) => [devicePort, targetPort])}
}

test('an app on the device reaches the service, with everything both of them send', async(t) => {
    const {manager} = setUp(t)
    const [question, answer] = [randomBytes(3_000_000), randomBytes(3_000_000)]
    // Answers only once it knows that the question is complete.
    const service = await listen(t, async socket => {
        const received = await buffer(socket.iterator({destroyOnReturn: false}))
        socket.write(md5(received))
        socket.end(answer)
    })
    const port = await freePort()
    await manager.add(...to(port, service.address().port))

    await Promise.all(Array.from({length: 3}, async() => {
        const app = connect(port)
        app.end(question)
        const received = await buffer(app)
        assert.equal(received.subarray(0, 32).toString(), md5(question))
        assert.equal(md5(received.subarray(32)), md5(answer))
    }))
})

test('an app that reads late still gets the end of the answer, when the service has closed long ago', async(t) => {
    const {device, manager} = setUp(t)
    // More than the connection to the device takes in at once, and little enough for the service to be done.
    const answer = randomBytes(100_000)
    const reading = Promise.withResolvers()
    const closed = Promise.withResolvers()
    device.reading = reading.promise
    const service = await listen(t, socket => {
        socket.resume().once('close', closed.resolve)
        socket.end(answer)
    })
    const port = await freePort()
    await manager.add(...to(port, service.address().port))

    const app = connect(port)
    app.end()
    await closed.promise
    await delay(20)
    reading.resolve()
    assert.equal(md5(await buffer(app)), md5(answer))
})

test('an app notices when nothing answers, or when the service breaks off', async(t) => {
    const {manager} = setUp(t)
    const breaking = await listen(t, socket => socket.write('half an ans', () => socket.resetAndDestroy()))
    const [silent, broken] = [await freePort(), await freePort()]
    await manager.add(...to(silent, await freePort()))
    await manager.add(...to(broken, breaking.address().port))

    for (const port of [silent, broken]) {
        const [err] = await once(net.connect(port, '127.0.0.1').resume(), 'error')
        assert.equal(err.code, 'ECONNRESET')
    }
})

test('a connection to the service that does not open is tried again', async(t) => {
    const {manager} = setUp(t)
    const service = await listen(t, socket => socket.end('answer'))
    const {port: servicePort} = service.address()
    const port = await freePort()
    await manager.add(...to(port, servicePort))

    const open = net.connect
    let attempts = 0
    t.mock.method(net, 'connect', (...args) => (
        args[0].port === servicePort && !attempts++ ? new net.Socket() : open(...args)
    ))
    assert.equal((await buffer(connect(port))).toString(), 'answer')
    assert.equal(attempts, 2)
})

test('a port does not lead to the services of Mercury itself, whatever name is used for them', async(t) => {
    const {manager} = setUp(t)
    let connections = 0
    const service = await listen(t, () => connections++)
    for (const targetHost of ['localhost', '127.1', '0', '::ffff:127.0.0.1']) {
        const port = await freePort()
        await manager.add(String(port), {devicePort: port, targetHost, targetPort: service.address().port})
        const [err] = await once(net.connect(port, '127.0.0.1').resume(), 'error')
        assert.equal(err.code, 'ECONNRESET', targetHost)
    }
    assert.equal(connections, 0)

    const inDocker = await ownServices({
        inContainer: true,
        interfaces: {eth0: [
            {address: '172.18.0.7', cidr: '172.18.0.7/16'},
            {address: 'fd00:18::7', cidr: 'fd00:18::7/64'}
        ]},
        resolve: async name => {
            assert.match(name, /\.docker\.internal$/)
            return name.startsWith('host') ? [{address: '192.168.65.254'}] : Promise.reject(new Error('ENOTFOUND'))
        }
    })
    const isOwn = address => inDocker.check(address, net.isIPv6(address) ? 'ipv6' : 'ipv4')
    for (const address of ['172.18.0.2', '::ffff:172.18.0.2', 'fd00:18::2', '192.168.65.254', '127.0.0.1', '169.254.169.254']) {
        assert.equal(isOwn(address), true, address)
    }
    for (const address of ['192.168.1.20', '10.0.0.5', '172.19.0.2', 'fd00:19::2']) {
        assert.equal(isOwn(address), false, address)
    }
    const onTheMac = await ownServices({inContainer: false, resolve: () => assert.fail('not needed')})
    assert.equal(onTheMac.check('192.168.1.20'), false)
})

test('a port leads to one service at a time and is closed when it is removed', async(t) => {
    const {manager, ports} = setUp(t)
    const changes = []
    manager.on('add', id => changes.push(`+${id}`)).on('remove', id => changes.push(`-${id}`))
    const services = await Promise.all(['first', 'second'].map(name => listen(t, socket => socket.end(name))))
    const [first, second] = services.map(service => service.address().port)
    const port = await freePort()
    const ask = async() => (await buffer(connect(port))).toString()

    await manager.add(...to(port, first))
    assert.equal(await ask(), 'first')
    await manager.add(...to(port, second))
    assert.equal(await ask(), 'second')
    assert.deepEqual(ports(), [[port, second]])

    await manager.remove(String(port))
    assert.deepEqual(ports(), [])
    assert.deepEqual(changes, [`+${port}`, `-${port}`, `+${port}`, `-${port}`])
    await delay(20)
    const [err] = await once(connect(port), 'error')
    assert.equal(err.code, 'ECONNREFUSED')
})

test('a port that the device does not open is not listed, and the page learns why', async(t) => {
    const {manager, ports} = setUp(t)
    const taken = (await listen(t, () => {})).address().port

    await assert.rejects(manager.add(...to(taken, 80)), err => failure(err) === 'fail_port_in_use')
    for (const [devicePort, targetPort] of [[0, 80], [65536, 80], [8080, 0], [8080, 70000]]) {
        await assert.rejects(manager.add(...to(devicePort, targetPort)), err => failure(err) === 'fail_forward')
    }
    assert.deepEqual(ports(), [])

    assert.equal(failure(new Error('bind failed: EACCES (Permission denied)')), 'fail_port_denied')
    assert.equal(failure(new Error('bind failed: EADDRINUSE (Address already in use)')), 'fail_port_in_use')
})

test('the program on the device starts with the first port and ends when the user leaves', async(t) => {
    const {device, manager, ports} = setUp(t)
    const [first, second, third] = [await freePort(), await freePort(), await freePort()]
    assert.equal(device.started.length, 0)

    await Promise.all([manager.add(...to(first, 80)), manager.add(...to(second, 80))])
    assert.equal(device.started.length, 1)
    assert.match(device.started[0].command, /app_process \/ io\.mercury\.Forward mercury-forward-[\w-]+$/)

    // Leaving comes after a port that is still being opened.
    const opening = manager.add(...to(third, 80))
    await Promise.all([opening, manager.removeAll()])
    assert.deepEqual(ports(), [])
    assert.equal(device.started[0].output.destroyed, true)

    await manager.add(...to(first, 80))
    assert.deepEqual(ports(), [[first, 80]])
    assert.equal(device.started.length, 2)
})

test('an app that connects while the port is being closed is turned away', async(t) => {
    const {device, manager} = setUp(t)
    let connections = 0
    const service = await listen(t, () => connections++)
    const port = await freePort()
    await manager.add(...to(port, service.address().port))

    const {openLocal} = device
    const taking = Promise.withResolvers()
    device.openLocal = async() => {
        await taking.promise
        return openLocal()
    }
    const app = connect(port)
    await once(app, 'connect')
    await delay(20)
    await manager.removeAll()
    taking.resolve()
    await delay(50)
    app.destroy()
    assert.equal(connections, 0)
    assert.equal(device.started.length, 1)
})

test('the ports are gone from the list when the program on the device ends', async(t) => {
    const {device, manager, ports} = setUp(t)
    const port = await freePort()
    await manager.add(...to(port, 80))

    const removed = once(manager, 'remove')
    device.started[0].output.destroy()
    assert.deepEqual(await removed, [String(port)])
    assert.deepEqual(ports(), [])

    await manager.add(...to(port, 80))
    assert.equal(device.started.length, 2)
})

test('the page gets an answer to everything it asks for, and the list of open ports', async(t) => {
    const [router, group, answers, lists] = [new WireRouter(), new EventEmitter(), [], []]
    const manager = await forward.invoke({serial: 'phone-1'}, {getDevice: fakeDevice}, router, {
        send: ([channel, data]) => {
            const {message} = Envelope.fromBinary(data)
            if (channel === 'reply') {
                const {success, data: result} = Any.unpack(message, TransactionDoneMessage)
                answers.push([success, result])
            }
            else {
                lists.push(Any.unpack(message, ReverseForwardsEvent).forwards.map(({devicePort}) => devicePort))
            }
        }
    }, group)
    t.after(() => manager.removeAll())
    const ask = async(type, message) => {
        router.handler()('phone', wireutil.tr('reply', type, message))
        while (!answers.length) {
            await delay(5)
        }
        return answers.pop()
    }
    const [port, silent, taken] = [await freePort(), await freePort(), (await listen(t, () => {})).address().port]
    const [id, target] = to(port, taken)

    assert.deepEqual(await ask(ForwardTestMessage, {targetHost: '127.0.0.1', targetPort: taken}), [true, 'success'])
    assert.deepEqual(await ask(ForwardTestMessage, {targetHost: '127.0.0.1', targetPort: silent}), [false, 'fail_connect'])
    assert.deepEqual(await ask(ForwardCreateMessage, {id: 'x', ...target, devicePort: taken}), [false, 'fail_port_in_use'])
    assert.deepEqual(await ask(ForwardCreateMessage, {id, ...target}), [true, 'success'])
    await delay(250)
    assert.deepEqual(await ask(ForwardRemoveMessage, {id}), [true, 'success'])
    await delay(250)
    await ask(ForwardCreateMessage, {id, ...target})
    group.emit('leave')
    await delay(250)
    assert.deepEqual(lists, [[port], [], []])
})

test('blocks can arrive in any pieces, and a connection that breaks off is not taken for the end', async() => {
    const writer = new BlockWriter()
    writer.write('Hello ')
    writer.end('world')
    const sent = await buffer(writer)
    assert.deepEqual([...sent], [0, 0, 0, 6, ...Buffer.from('Hello '), 0, 0, 0, 5, ...Buffer.from('world'), 0, 0, 0, 0])

    for (const size of [1, 3, 7, sent.length]) {
        const reader = new BlockReader()
        for (let at = 0; at < sent.length; at += size) {
            reader.write(sent.subarray(at, at + size))
        }
        assert.equal((await buffer(reader)).toString(), 'Hello world', `in pieces of ${size}`)
    }

    const cut = new BlockReader()
    cut.end(sent.subarray(0, 12))
    await assert.rejects(buffer(cut), /The connection broke/)
})

test('"localhost" on the page is the computer of the user', () => {
    for (const local of ['localhost', 'LOCALHOST', ' localhost ', '127.0.0.1', '127.1.2.3', '0.0.0.0', '::1', '[::1]', '::', '', undefined]) {
        assert.equal(targetHost(local, '192.168.1.20'), '192.168.1.20', String(local))
    }
    assert.equal(targetHost('localhost', '::ffff:192.168.1.20'), '192.168.1.20')
    assert.equal(targetHost('localhost', '::1'), '::1')
    assert.equal(targetHost(' api.example.com ', '192.168.1.20'), 'api.example.com')
    assert.equal(targetHost('[fd00::5]', '192.168.1.20'), 'fd00::5')
    assert.equal(targetHost('127.example.com', '192.168.1.20'), '127.example.com')
})
