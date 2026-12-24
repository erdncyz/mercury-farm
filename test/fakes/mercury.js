import {spawn} from 'node:child_process'
import {once} from 'node:events'
import http from 'node:http'
import * as zmq from 'zeromq'
import {Any} from '../../lib/wire/google/protobuf/any.js'
import {decode} from '../../lib/util/jwtutil.js'
import wireutil from '../../lib/wire/util.js'
import * as wire from '../../lib/wire/wire.js'

const types = Object.values(wire).filter(type => type?.typeName)

/**
 * The rest of Mercury as one of its units sees it: the message bus and the storage with an uploaded file.
 *
 * @param {{command: string[], env?: object, upload?: Buffer | null}} options `command` gets the addresses added,
 *     that of the storage only for a unit that has to do with files (`upload` is not null)
 */
export const startBench = async({command, env = {}, upload = Buffer.alloc(0)}) => {
    const pull = new zmq.Pull()
    const pub = new zmq.Publisher()
    await pull.bind('tcp://127.0.0.1:*')
    await pub.bind('tcp://127.0.0.1:*')

    const stored = []
    // As strict as the real one: only somebody with a token may fetch or leave a file.
    const isKnown = ({authorization, internal}) => {
        const [, token] = (authorization || internal || '').split(' ')
        try {
            return Boolean(decode(token, env.SECRET)?.email)
        }
        catch {
            return false
        }
    }
    const storage = http.createServer(async(request, response) => {
        if (!isKnown(request.headers)) {
            response.writeHead(401).end()
            return
        }
        if (request.method === 'GET') {
            response.end(upload)
            return
        }
        const chunks = []
        for await (const chunk of request) {
            chunks.push(chunk)
        }
        stored.push(Buffer.concat(chunks))
        response.writeHead(201).end(JSON.stringify({resources: {file: {href: '/s/image/1/screen.jpg'}}}))
    }).listen(0, '127.0.0.1')
    await once(storage, 'listening')

    const unit = spawn(process.execPath, [
        'bin/mercury.mjs', ...command,
        '--connect-push', pull.lastEndpoint, '--connect-sub', pub.lastEndpoint,
        ...upload ? ['--storage-url', `http://127.0.0.1:${storage.address().port}/`] : []
    ], {env: {...process.env, ...env}, stdio: ['ignore', 'pipe', 'pipe', 'ipc']})
    let log = ''
    unit.stdout.on('data', chunk => (log += chunk))
    unit.stderr.on('data', chunk => (log += chunk))
    const ended = once(unit, 'exit')

    const received = []
    const waiting = new Set()
    const reader = (async() => {
        for await (const [channel, data] of pull) {
            const {message, channel: reply} = wire.Envelope.fromBinary(data)
            const type = types.find(({typeName}) => Any.typeNameToUrl(typeName) === message.typeUrl)
            const item = {channel: channel.toString(), type, body: Any.unpack(message, type), reply}
            received.push(item)
            bench.onMessage?.(item)
            waiting.forEach(check => check())
        }
    })().catch(() => {})

    const bench = {
        ended,
        stored,
        received,
        pid: unit.pid,
        log: () => log,

        /** @type {((item: {channel: string, type: any, body: any, reply?: string}) => void) | undefined} */
        onMessage: undefined,

        /** The next message of this type; each one is given out once. */
        next: (type, matches = () => true, timeout = 40_000) => new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                waiting.delete(check)
                reject(new Error(`No ${type.typeName} within ${timeout} ms. The unit said:\n${log}`))
            }, timeout)
            const check = () => {
                const index = received.findIndex(item => item.type === type && matches(item.body, item))
                if (index >= 0) {
                    clearTimeout(timer)
                    waiting.delete(check)
                    resolve(received.splice(index, 1)[0].body)
                }
            }
            waiting.add(check)
            check()
        }),
        send: (channel, type, body = {}, reply) => pub.send([channel, wireutil.pack(type, type.create(body), reply)]),

        /** Sends a request the way the page does and waits for the final answer. */
        ask: async(channel, type, body) => {
            const reply = `tx.${Math.random()}`
            await bench.send(channel, type, body, reply)
            const {success, data, body: content} = await bench.next(wire.TransactionDoneMessage, (_, item) => item.channel === reply)
            return {success, data, content: content && JSON.parse(content)}
        },
        progress: () => received.filter(({type}) => type === wire.TransactionProgressMessage)
            .map(({body}) => `${body.data} ${body.progress}`),

        /** What a unit sees when the process that started it was killed. */
        abandon: () => unit.disconnect(),

        /** @param {NodeJS.Signals} [signal] */
        stop: async(signal = 'SIGKILL') => {
            unit.kill(signal)
            await ended
            pull.close()
            pub.close()
            await reader
            storage.close()
        }
    }
    return bench
}
