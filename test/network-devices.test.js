import assert from 'node:assert/strict'
import net from 'node:net'
import test from 'node:test'
import {setTimeout as sleep} from 'node:timers/promises'
import deviceAdb from '../lib/units/device/support/adb.js'
import ADBObserver from '../lib/units/provider/ADBObserver.js'
import {
    adbCommand, isUnwantedRemote, keepNetworkDevicesConnected, parseNetworkDevices
} from '../lib/units/provider/network-devices.js'
import {startFakeAdb} from './fakes/adb.js'

const TV = '192.168.1.50:5555'

const until = async(check, message, timeout = 3000) => {
    for (const end = Date.now() + timeout; Date.now() < end;) {
        if (check()) return
        await sleep(5)
    }
    assert.fail(message)
}

const recorder = () => {
    const lines = []
    const write = level => (format, ...args) => lines.push([level, format, ...args])
    return {lines, info: write('info'), warn: write('warn')}
}

test('network device addresses become the serials ADB lists', () => {
    assert.deepEqual(parseNetworkDevices(' 192.168.1.50, tv.local:5556,,[fe80::1] , 192.168.1.50:5555 '), {
        serials: [TV, 'tv.local:5556', '[fe80::1]:5555'],
        invalid: []
    })
    assert.deepEqual(parseNetworkDevices('living room, 192.168.1.50:, 192.168.1.51:70000, http://tv').serials, [])
    assert.equal(parseNetworkDevices('living room, 192.168.1.50:, 192.168.1.51:70000, http://tv').invalid.length, 4)
    assert.deepEqual(parseNetworkDevices(undefined), {serials: [], invalid: []})
})

test('only configured network devices are taken, not the endpoints Appium connects to on the same host', () => {
    const serials = [TV]
    assert.equal(isUnwantedRemote(TV, {serials}), false)
    assert.equal(isUnwantedRemote('192.168.1.20:12010', {serials}), true)
    assert.equal(isUnwantedRemote('192.168.1.20:12010', {serials, allowRemote: true}), false)
    // USB devices and TVs paired through wireless debugging have no port in their serial.
    assert.equal(isUnwantedRemote('R58N12ABCDE', {serials}), false)
    assert.equal(isUnwantedRemote('adb-TV123-abcdef._adb-tls-connect._tcp', {serials}), false)
})

test('a host command returns the answer, and rejects on FAIL, on a closed connection and on a timeout', async() => {
    const adb = await startFakeAdb({connect: async serial => {
        if (serial === 'slow') await sleep(200)
        return `connected to ${serial}`
    }})
    const {host, port} = adb
    assert.equal(await adbCommand({host, port, command: `host:connect:${TV}`}), `connected to ${TV}`)
    await assert.rejects(adbCommand({host, port, command: 'host:nope'}), /^Error: unknown$/)
    await assert.rejects(adbCommand({host, port, command: 'host:connect:slow', timeoutMs: 20}), /did not answer/)
    await adb.close()
    await assert.rejects(adbCommand({host, port, command: 'host:devices'}), /ECONNREFUSED/)
})

test('a device answers a command with its first line, which may come in pieces or without an end of line', async t => {
    const answers = {pieces: ['OK', 'AY3', '4\n', 'more'], bare: ['OKAY', '34'], refused: ['FAIL0006', 'closed'], nothing: ['OK']}
    const server = net.createServer(socket => {
        let serial
        socket.on('error', () => {})
        socket.on('data', async data => {
            if (!serial) {
                serial = data.toString().split('host:transport:')[1]
                socket.write('OKAY')
                return
            }
            for (const piece of answers[serial]) {
                socket.write(piece)
                await sleep(5)
            }
            socket.end()
        })
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => server.close())
    const ask = serial => adbCommand({host: '127.0.0.1', port: server.address().port, serial, command: 'shell:getprop sdk'})
    assert.equal(await ask('pieces'), '34')
    assert.equal(await ask('bare'), '34')
    await assert.rejects(ask('refused'), /^Error: closed$/)
    await assert.rejects(ask('nothing'), /closed the connection during "shell:getprop sdk"/)
})

test('a configured TV is connected once it answers, and its failure is logged once', async() => {
    let answer = `failed to connect to '${TV}': Host is down`
    const adb = await startFakeAdb({connect: async serial => {
        if (/^connected/.test(answer)) adb.devices.set(serial, 'device')
        return answer
    }})
    const log = recorder()
    const stop = keepNetworkDevicesConnected({
        serials: [TV], host: adb.host, port: adb.port, log, retryMs: 5,
        getDevice: serial => adb.devices.has(serial) ? {serial, type: adb.devices.get(serial)} : undefined
    })
    await until(() => adb.commands.length >= 4, 'the connector stopped trying')
    assert.equal(log.lines.length, 1)
    assert.equal(log.lines[0][0], 'warn')
    assert.match(log.lines[0].at(-1), /Host is down/)

    answer = `connected to ${TV}`
    await until(() => log.lines.length === 2, 'the TV was not connected')
    assert.deepEqual(log.lines[1], ['info', 'Connected to network device "%s"', TV])

    // Connected: no further attempts.
    await sleep(30)
    const attempts = adb.commands.length
    await sleep(40)
    assert.equal(adb.commands.length, attempts)

    // Dropped, and off again: tried again and logged again.
    answer = `failed to connect to '${TV}': Host is down`
    adb.devices.delete(TV)
    await until(() => log.lines.length === 3, 'the lost TV was not tried again')
    stop()
    const stopped = adb.commands.length
    await sleep(40)
    assert.ok(adb.commands.length <= stopped + 1)
    await adb.close()
})

test('a TV that stays offline is reconnected, one that is only passing through offline is not', async() => {
    const reconnects = []
    const tv = {serial: TV, type: 'offline', reconnect: async() => {
        reconnects.push(tv.type)
        tv.type = 'device'
        return true
    }}
    const stop = keepNetworkDevicesConnected({
        serials: [TV], host: '127.0.0.1', port: 1, log: recorder(), retryMs: 5, getDevice: () => tv
    })
    await until(() => reconnects.length === 1, 'the offline TV was not reconnected')
    await sleep(40)
    assert.deepEqual(reconnects, ['offline'])

    tv.type = 'unauthorized'
    await sleep(40)
    assert.equal(reconnects.length, 1, 'a TV that waits for its key prompt must be left alone')
    stop()
})

test('a TV that is slow to reconnect holds up no other device and is reported again', async() => {
    const adb = await startFakeAdb({
        devices: new Map([[TV, 'device'], ['USB1', 'device']]),
        connect: async serial => {
            await sleep(150)
            adb.devices.set(serial, 'device')
            return `connected to ${serial}`
        }
    })
    const observer = new ADBObserver({host: adb.host, port: adb.port, intervalMs: 10, healthCheckIntervalMs: 60_000})
    const events = []
    observer.on('connect', device => events.push(`connect ${device.serial}`))
    observer.on('disconnect', device => events.push(`disconnect ${device.serial}`))
    observer.on('error', error => events.push(`error ${error.message}`))
    observer.start()
    await until(() => events.length === 2, 'devices were not found')

    const reconnected = observer.getDevice(TV).reconnect()
    await until(() => events.includes(`disconnect ${TV}`), 'the drop was not seen while the TV was connecting')
    const polls = adb.commands.filter(command => command === 'host:devices').length
    await sleep(80)
    assert.ok(adb.commands.filter(command => command === 'host:devices').length > polls, 'polling waited for the TV')

    assert.equal(await reconnected, true)
    await until(() => events.filter(event => event === `connect ${TV}`).length === 2, 'the TV was not reported again')
    assert.deepEqual(events.filter(event => event.startsWith('error')), [])
    observer.destroy()
    await adb.close()
})

test('a TV that comes back from offline is reported with an update, which starts its worker', async() => {
    const adb = await startFakeAdb({devices: new Map([[TV, 'offline']]), connect: async serial => {
        adb.devices.set(serial, 'device')
        return `connected to ${serial}`
    }})
    const observer = new ADBObserver({host: adb.host, port: adb.port, intervalMs: 5_000, healthCheckIntervalMs: 60_000})
    const updates = []
    observer.on('update', (device, was) => updates.push([device.serial, was, device.type]))
    observer.start()
    await until(() => observer.getDevice(TV), 'the TV was not found')
    assert.equal(await observer.getDevice(TV).reconnect(), true)
    assert.equal(observer.getDevice(TV).type, 'offline', 'the poll must be the one that sees the change')
    await observer.pollDevices()
    assert.deepEqual(updates, [[TV, 'offline', 'device']])
    observer.destroy()
    await adb.close()
})

test('stopping the observer during a poll raises no unhandled error', async() => {
    const silent = net.createServer(socket => socket.on('error', () => {}))
    await new Promise(resolve => silent.listen(0, '127.0.0.1', resolve))
    const observer = new ADBObserver({host: '127.0.0.1', port: silent.address().port, intervalMs: 5_000})
    const errors = []
    observer.on('error', error => errors.push(error.message))
    observer.start()
    await sleep(30)
    observer.destroy()
    await sleep(30)
    assert.deepEqual(errors, [])
    silent.close()
})

test('the device worker reaches a TV through the ADB server, also when that server is local', async() => {
    const adb = await startFakeAdb({devices: new Map([[TV, 'device']])})
    await deviceAdb.invoke({serial: TV, adbHost: adb.host, adbPort: adb.port, bootCompleteTimeout: 2000})
    assert.equal(adb.commands[0], `host:transport:${TV}`)
    assert.match(adb.commands[1], /^shell:.*sys\.boot_completed/)
    await adb.close()
})
