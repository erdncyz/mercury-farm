import {chmod, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {WebSocketServer} from 'ws'

const listen = (server, port = 0) => new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve(server.address().port))
})

/** Stands in for Samsung's sdb: hands its arguments to the fake TV and prints the answer. */
const sdbTool = port => `#!${process.execPath}
const socket = require('net').connect(${port}, '127.0.0.1')
socket.end(JSON.stringify(process.argv.slice(2)))
socket.pipe(process.stdout)
socket.on('error', err => { console.log('error: ' + err.message); process.exit(1) })
`

/**
 * The page of an open app as Chrome's debugger shows it, with one line already on its console.
 * @returns {Promise<{port: number, print: (...values: any[]) => void, close: () => void}>}
 */
export const startFakePage = async(title = 'Demo') => {
    const html = `<html><head><title>${title}</title></head><body><h1>${title}</h1></body></html>`

    // Objects come as a reference, the way the first lines of a real app do.
    const remote = value => typeof value === 'object' ?
        {type: 'object', objectId: JSON.stringify(value), description: 'Object'} :
        {type: typeof value, value}
    const clients = new Set()
    const server = http.createServer((request, response) => {
        response.setHeader('content-type', 'application/json')
        response.end(JSON.stringify([
            {id: 'worker', type: 'service_worker', url: 'app:///worker.js'},
            {id: 'page', type: 'page', title, url: 'app:///index.html'}
        ]))
    })

    const emitConsole = (client, values) => client.send(JSON.stringify({
        method: 'Runtime.consoleAPICalled',
        params: {type: 'log', args: values.map(remote), executionContextId: 1, timestamp: Date.now()}
    }))

    const answers = {
        'Runtime.enable': (params, client) => {
            emitConsole(client, [`${title} started`])
            return {}
        },
        'DOM.getDocument': () => ({root: {nodeId: 1}}),
        'DOM.getOuterHTML': () => ({outerHTML: html}),
        'Page.getResourceTree': () => ({frameTree: {
            frame: {id: 'frame', url: 'app:///index.html'},
            resources: [{url: 'app:///main.js', type: 'Script', mimeType: 'text/javascript'}]
        }}),
        'Page.getResourceContent': ({frameId, url}) => ({content: `// ${frameId} ${url}`, base64Encoded: false}),
        'Runtime.getProperties': ({objectId}) => ({
            result: Object.entries(JSON.parse(objectId)).map(([name, value]) => ({name, enumerable: true, value: remote(value)}))
        }),
        'Runtime.evaluate': ({expression}) => expression === 'broken(' ?
            {
                result: {type: 'object', subtype: 'error', description: 'SyntaxError: Unexpected end of input'},
                exceptionDetails: {text: 'Uncaught'}
            } :
            {result: remote(expression.length)}
    }

    const sockets = new WebSocketServer({server})
    sockets.on('connection', client => {
        clients.add(client)
        client.on('close', () => clients.delete(client))
        client.on('message', message => {
            const {id, method, params} = JSON.parse(message.toString())
            client.send(JSON.stringify({id, result: answers[method]?.(params, client) || {}}))
        })
    })

    return {
        port: await listen(server),
        print: (...values) => clients.forEach(client => emitConsole(client, values)),
        close: () => {
            clients.forEach(client => client.terminate())
            server.close()
        }
    }
}

/**
 * A Samsung TV behind Samsung's sdb tool.
 *
 * `retail` is a TV as sold: no shell, only its own commands (`sdb shell 0 ...`). Otherwise it answers like the
 * emulator, which has a shell and none of these commands. The wording follows the public logs of real TVs.
 */
export const startFakeSamsungTv = async({
    retail = true,
    version = '6.5',
    model = 'QE55Q80AATXTR',
    apps = {'abcdefghij.Demo': 'Demo', 'klmnopqrst.Player': 'Player'},
    openPage = title => startFakePage(title),

    // Some TVs open the debug port of an app to the network; the others only through `sdb forward`.
    debugPortOpen = true,
    refuseUninstall = false,
    port = 0
} = {}) => {
    const home = await mkdtemp(join(tmpdir(), 'fake-samsung-tv-'))
    const installed = new Map(Object.entries(apps))
    const files = new Map()
    const forwards = new Map()
    const calls = []
    let running = null
    let link = null

    // The sdb port: one client at a time, like the real one.
    const clients = new Set()
    const tvPort = net.createServer(socket => {
        if (clients.size) {
            socket.destroy()
            return
        }
        clients.add(socket)
        socket.on('error', () => {})
        socket.on('close', () => clients.delete(socket))
        socket.resume()
    })

    const close = id => {
        if (running?.id === id) {
            const {page} = running
            running = {...running, closing: true}
            setTimeout(() => {
                page.close()
                running = null
            }, 600)
        }
    }

    const open = async id => {
        const page = await openPage(installed.get(id))
        running = {id, page, port: debugPortOpen ? page.port : 9}
        return running
    }

    const list = () => [...installed].map(([id, title]) => [
        '-'.repeat(60),
        `--------app_id        = ${id.split('.')[0]}--------`,
        `--------app_title      = ${title}--------`,
        `--------app_tizen_id   = ${id}--------`,
        '--------is_removable   = 1--------',
        '-'.repeat(60)
    ].join('\n')).join('\n\n') + `\n\n--------apps count: ${installed.size}--------\n`

    const table = () => [
        '\t\t Application List for user 5001',
        '\t\t User\'s Application ',
        '\t\t Name \t\t AppID ',
        '=================================================',
        ...[...installed].map(([id, title]) => `\t '${title}'\t '${id}'`),
        '================================================='
    ].join('\r\n')

    const ownCommands = {
        vd_applist: list,
        was_kill: id => {
            close(id)
            return `Kill ${id} result: ${running?.id === id ? 'true' : 'false'}\n`
        },
        debug: async(id, time) => {
            if (!installed.has(id)) {
                return 'closed'
            }
            if (running?.id === id) {
                return new Promise(() => {}) // the real command hangs, too
            }
            if (parseInt(version, 10) < 4 && !time) {
                return 'closed'
            }
            const app = await open(id)
            return `... successfully launched pid = 32003 with debug 1 port: ${app.port}\r\n`
        },
        vd_appinstall: async(id, path) => {
            const file = files.get(path)
            if (!file) {
                return `app_id[${id}] install failed[-1], reason: no such file\n`
            }
            if (file.includes('unsigned')) {
                return `app_id[${id}] install start\napp_id[${id}] installing[8]\n` +
                    `app_id[${id}] install failed[118, -12], reason: Check certificate error : ` +
                    ':Invalid certificate chain with certificate in signature.:<-3>\nspend time for wascmd is [412]ms\n'
            }
            installed.set(id, `Installed ${id.split('.')[1]}`)
            return ['install start', ...[8, 34, 71, 100].map(percent => `installing[${percent}]`), 'install completed']
                .map(line => `app_id[${id}] ${line}\n`).join('') + 'spend time for wascmd is [2451]ms\n'
        },
        vd_appuninstall: id => {
            if (refuseUninstall || !installed.delete(id)) {
                return `app_id[${id}] uninstall start\napp_id[${id}] uninstall failed[116]\n`
            }
            return `app_id[${id}] uninstall start\napp_id[${id}] uninstall completed\n`
        }
    }

    const shell = async(words) => {
        if (retail) {
            const [zero, name, ...rest] = words
            const command = zero === '0' && ownCommands[name]
            return command ? await command(...rest) : 'closed\n'
        }

        const [name, ...rest] = words.join(' ').split(' ')
        if (name === '0') {
            return '/bin/sh: line 1: 0: command not found\n'
        }
        if (name === 'app_launcher') {
            const id = rest.at(-1)
            if (rest[0] === '--list') {
                return table()
            }
            if (rest.includes('-s')) {
                return installed.has(id) ?
                    `... successfully launched pid = 4242 with debug 1 port: ${(await open(id)).port}\n` :
                    '... launch failed\n'
            }
            close(id)
            return `result: App ${id} is ${running ? 'Terminated' : 'not running'}\n`
        }
        if (words.join(' ') === 'cat /sys/class/graphics/fb0/virtual_size') {
            return '1280,2160\n'
        }
        return `/bin/sh: line 1: ${name}: command not found\n`
    }

    const forward = async(local, remote) => {
        await forwards.get(local)?.close()
        const server = net.createServer(socket => {
            const target = running && Number(remote.slice(4)) === running.port ? running.page.port : 9
            const upstream = net.connect(target, '127.0.0.1')
            for (const [from, to] of [[socket, upstream], [upstream, socket]]) {
                from.on('error', () => to.destroy())
                from.pipe(to)
            }
        })
        forwards.set(local, server)
        await listen(server, Number(local.slice(4)))
        return ''
    }

    const onTv = async([command, ...args]) => {
        switch (command) {
        case 'capability':
            return [
                'secure_protocol:enabled',
                `intershell_support:${retail ? 'disabled' : 'enabled'}`,
                'profile_name:tv',
                'vendor_name:Samsung',
                'cpu_arch:armv7',
                'sdk_toolpath:/home/owner/share/tmp/sdk_tools',
                `platform_version:${version}`
            ].join('\n') + '\n'
        case 'shell':
            return await shell(args)
        case 'push':
            files.set(args[1], await readFile(args[0], 'latin1'))
            return `pushed   ${args[0].split('/').at(-1)}   100%   1KB   0KB/s\n1 file(s) pushed. 0 file(s) skipped.\n`
        case 'forward':
            return await forward(...args)
        case 'install': {
            installed.set('uvwxyzabcd.Emulated', 'Emulated')
            return 'path is /tmp/x.wgt\nkey[start] val[install]\nkey[install_percent] val[100]\nkey[end] val[ok]\n'
        }
        case 'uninstall': {
            const id = [...installed.keys()].find(key => key.startsWith(args[0]))
            installed.delete(id)
            return `key[start] val[uninstall]\nkey[end] val[${id ? 'ok' : 'fail'}]\n`
        }
        default:
            return `error: unknown command ${command}\n`
        }
    }

    const run = async(args) => {
        calls.push(args.join(' '))
        const [command, ...rest] = args

        if (command === 'connect') {
            if (link && !link.socket.destroyed) {
                return `${rest[0]} is already connected\n`
            }
            const [host, localPort] = rest[0].split(':')
            const socket = net.connect(Number(localPort), host)
            const connected = await new Promise(resolve => {
                socket.once('connect', () => resolve(true))
                socket.once('error', () => resolve(false))
            })
            if (!connected) {
                return `connecting to ${rest[0]} ...\nerror: failed to connect to remote target '${rest[0]}'\n`
            }
            socket.on('error', () => {})
            socket.resume()
            link = {serial: rest[0], socket}
            await sleep(50)
            return `connecting to ${rest[0]} ...\nconnected to ${rest[0]}\n`
        }
        if (command === 'disconnect') {
            link?.socket.destroy()
            link = null
            return ''
        }
        if (command === 'devices') {
            const alive = link && !link.socket.destroyed
            return `List of devices attached \n${alive ? `${link.serial}     \tdevice    \t${model}\n` : ''}`
        }
        if (command === '-s') {
            if (rest[0] !== link?.serial || link.socket.destroyed) {
                return 'error: target not found\n'
            }
            return await onTv(rest.slice(1))
        }
        return 'error: more than one target\n'
    }

    const tool = net.createServer({allowHalfOpen: true}, socket => {
        let request = ''
        socket.on('error', () => {})
        socket.on('data', chunk => (request += chunk))
        socket.on('end', async() => socket.end(await run(JSON.parse(request)).catch(err => `error: ${err.message}\n`)))
    })

    const path = join(home, 'tools', 'sdb')
    await mkdir(dirname(path))
    await writeFile(path, sdbTool(await listen(tool)))
    await chmod(path, 0o755)

    return {

        /** For TIZEN_HOME: Mercury looks for tools/sdb in it. */
        home,
        port: await listen(tvPort, port),
        calls,
        installed,
        get running() {
            return running
        },

        /** The TV is switched off. */
        turnOff: () => {
            tvPort.close()
            clients.forEach(client => client.destroy())
        },
        stop: async() => {
            running?.page.close()
            link?.socket.destroy()
            clients.forEach(client => client.destroy())
            forwards.forEach(server => server.close())
            tvPort.close()
            tool.close()
            tool.closeAllConnections?.()
            await rm(home, {recursive: true, force: true})
        }
    }
}
