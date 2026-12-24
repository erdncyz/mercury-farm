import {EventEmitter, once} from 'node:events'
import http from 'node:http'
import WebSocket from 'ws'
import dbapi from '../../lib/db/api.js'
import db from '../../lib/db/index.js'
import websocket from '../../lib/units/websocket/index.js'
import * as jwtutil from '../../lib/util/jwtutil.js'
import {freePort} from './ports.js'

const SECRET = 'test-secret'

/**
 * The websocket unit with a socket of every kind that only remembers what was sent.
 * Users whose address starts with "admin" are administrators; all of them are in the group "common".
 */
export const startWebsocket = async t => {
    const sent = []
    const sub = new EventEmitter()
    const socket = () => Object.assign(new EventEmitter(), {
        send: ([channel, data]) => {
            sent.push(channel)
            sub.emit('sent', channel, data)
        },
        subscribe() {},
        unsubscribe() {},
        close() {}
    })
    t.mock.method(db, 'createZMQSockets', async() => ({
        sub: Object.assign(sub, socket()), subdev: socket(), push: socket(), pushdev: socket()
    }))
    t.mock.method(db, 'connect', async() => {})
    t.mock.method(db, 'collection', () => ({insertOne: async() => {}, insertMany: async() => {}, createIndex: async() => {}}))
    t.mock.method(dbapi, 'loadUser', async email => ({
        email,
        name: email,
        group: `group of ${email}`,
        groups: {subscribed: ['common']},
        privilege: email.startsWith('admin') ? 'admin' : 'user'
    }))
    const {createServer} = http
    let server
    t.mock.method(http, 'createServer', (...args) => (server = createServer(...args)))
    await websocket({secret: SECRET, ssid: 'ssid', port: await freePort(), endpoints: {}})
    if (!server.listening) {
        await once(server, 'listening')
    }
    t.after(() => {
        server.closeAllConnections()
        server.close()
    })

    /** A page of the given user. */
    const open = async email => {
        const token = jwtutil.encode({payload: {email}, secret: SECRET, header: {exp: Date.now() + 60_000}})
        const page = new WebSocket(`ws://127.0.0.1:${server.address().port}/socket.io/?EIO=4&transport=websocket`)
        // The server lets go of a connection that has become a websocket.
        t.after(() => page.terminate())
        const packets = []
        page.on('message', data => {
            packets.push(String(data))
            page.emit('packet')
        })
        const packet = async start => {
            while (!packets.some(text => text.startsWith(start))) {
                await once(page, 'packet')
            }
            return packets.find(text => text.startsWith(start))
        }
        await packet('0')
        page.send(`40${JSON.stringify({token})}`)
        await packet('40')
        return {
            packets,
            packet,
            send: (...event) => page.send(`42${JSON.stringify(event)}`),
            close: () => page.close()
        }
    }

    /** Sends one event as the page does, and waits until the unit has handled it. */
    const emit = async(email, ...event) => {
        const page = await open(email)
        page.send(...event)
        // Events are handled in order: the answer to this one comes after the first.
        page.send('tx.punch', 'tx.done')
        await page.packet('42["tx.punch"')
        page.close()
    }
    return {sent, sub, open, emit}
}
