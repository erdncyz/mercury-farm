import {execFileSync} from 'node:child_process'
import {generateKeyPairSync, randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {chmod, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {setTimeout as sleep} from 'node:timers/promises'
import {WebSocketServer} from 'ws'

const listen = async(server, port = 0) => {
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    return server.address().port
}

const makeCertificate = async folder => {
    const [key, cert] = ['tv-key.pem', 'tv-cert.pem'].map(name => join(folder, name))
    execFileSync('openssl', [
        'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-subj', '/CN=LG webOS TV', '-keyout', key, '-out', cert
    ], {stdio: 'ignore'})
    return {key: await readFile(key), cert: await readFile(cert)}
}

/** A path among the options of ssh, read as ssh does: quoted, and with "%h" and the like filled in. */
const sshPath = (args, name) => args.find(arg => arg.startsWith(`${name}=`))
    .replace(/^\w+="(.*)"$/, '$1')
    .replace(/%(.)/g, (_, letter) => letter === '%' ? '%' : 'filled in')

/** Stands in for the ssh program: hands its arguments and input to the fake TV and does what that answers. */
const sshTool = port => `#!${process.execPath}
const socket = require('net').connect(${port}, '127.0.0.1')
socket.write(JSON.stringify(process.argv.slice(2)) + '\\n')
process.stdin.pipe(socket)
require('readline').createInterface({input: socket}).on('line', line => {
    const {out, err, exit} = JSON.parse(line)
    if (out) process.stdout.write(out)
    if (err) process.stderr.write(err)
    if (exit !== undefined) process.exit(exit)
})
`

/**
 * An LG TV: SSAP over an encrypted and a plain WebSocket, the socket for the buttons of the remote,
 * and Developer Mode with its key server and an ssh program that leads to it.
 */
export const startFakeLgTv = async({
    uuid = randomUUID(),
    version = '9.2.0',
    model = 'OLED55C9PLA',
    apps = {netflix: 'Netflix', 'com.webos.app.browser': 'Web Browser'},
    // What the person in front of the TV does with the question: accept, refuse or ignore it.
    answer = 'accept',
    // Commands this software does not have.
    missing = [],
    secure = true,
    developer = true,
    passphrase = 'A1B2C3',
    port = 0
} = {}) => {
    const folder = await mkdtemp(join(tmpdir(), 'fake-lg-tv-'))
    const installed = new Map(Object.entries(apps))
    const keys = new Set()
    const tv = {
        uuid, answer, installed, keys, buttons: [], requests: [], prompts: 0, registrations: [], text: '', enters: 0, opened: [],
        front: 'com.webos.app.home', power: 'Active', typing: false, playing: false,
        picture: Buffer.from([0xff, 0xd8, 0xff, 2]), pictures: 0, passphrase, home: folder, commands: [], uploads: []
    }

    /** @type {Map<string, Set<() => void>>} */
    const followers = new Map()
    const changed = uri => followers.get(uri)?.forEach(tell => tell())
    const values = {
        'com.webos.applicationManager/getForegroundAppInfo': () => ({appId: tv.front}),
        'com.webos.service.tvpower/power/getPowerState': () => ({state: tv.power}),
        'com.webos.service.ime/registerRemoteKeyboard': () => ({currentWidget: {focus: tv.typing, contentType: 'text'}})
    }
    const set = (name, value, uri) => {
        tv[name] = value
        changed(uri)
    }
    tv.show = id => set('front', id, 'com.webos.applicationManager/getForegroundAppInfo')
    tv.setPower = state => set('power', state, 'com.webos.service.tvpower/power/getPowerState')
    tv.openTextField = open => set('typing', open, 'com.webos.service.ime/registerRemoteKeyboard')

    const refused = text => ({returnValue: false, errorCode: -101, errorText: text})
    const launch = id => {
        if (!installed.has(id) && !id.startsWith('com.')) {
            return refused(`"${id}" was not found OR Unsupported Application Type`)
        }
        tv.show(id)
        return {id, sessionId: 'abc'}
    }
    const commands = {
        'system/getSystemInfo': () => ({modelName: model, features: {'3d': false}}),
        'com.webos.applicationManager/listLaunchPoints': () => ({
            launchPoints: [...installed].map(([id, title]) => ({id, title, icon: `http://127.0.0.1/${id}.png`}))
        }),
        'com.webos.service.connectionmanager/getinfo': () => ({wiredInfo: {macAddress: 'aa:bb:cc:00:00:03'}}),
        'com.webos.media/getForegroundAppInfo': () => ({
            foregroundAppInfo: [{appId: tv.front, playState: tv.playing ? 'playing' : 'paused'}]
        }),
        'system.launcher/launch': ({id}) => launch(id),
        'system.launcher/close': ({id}) => {
            if (tv.front === id) {
                tv.show('com.webos.app.home')
            }
            return {}
        },
        'system.launcher/open': ({target}) => {
            tv.opened.push(target)
            tv.show('com.webos.app.browser')
            return {}
        },
        'system/turnOn': () => {
            tv.setPower('Active')
            return {}
        },
        'com.webos.service.tvpower/power/turnOnScreen': () => {
            tv.setPower('Active')
            return {}
        },
        'com.webos.service.ime/insertText': ({text}) => {
            tv.text += text
            return {}
        },
        'com.webos.service.ime/deleteCharacters': ({count}) => {
            tv.text = tv.text.slice(0, -count)
            return {}
        },
        'com.webos.service.ime/sendEnterKey': () => {
            tv.enters += 1
            return {}
        },
        'tv/executeOneShot': (payload, address) => {
            tv.pictures += 1
            return {imageUri: `${address.replace(/^ws/, 'http')}/resources/${tv.pictures}/capture.jpg`}
        },
        'com.webos.service.networkinput/getPointerInputSocket': (payload, address) => ({
            // The TV names itself in ways only it understands.
            socketPath: `${address.replace('127.0.0.1', 'lgwebostv')}/resources/abc/netinput.pointer.sock`
        })
    }

    const servers = []
    const sockets = new WebSocketServer({noServer: true})
    const serve = async(server, scheme, usePort) => {
        servers.push(server)
        const address = `${scheme}://127.0.0.1:${await listen(server, usePort)}`
        server.on('request', (request, response) => {
            response.writeHead(/capture\.jpg$/.test(request.url) ? 200 : 404).end(tv.picture)
        })
        server.on('upgrade', (request, socket, head) => sockets.handleUpgrade(request, socket, head, client => {
            if (request.url.endsWith('netinput.pointer.sock')) {
                client.on('message', message => tv.buttons.push(/^type:button\nname:(\w+)\n\n$/.exec(message.toString())?.[1]))
                return
            }
            control(client, address)
        }))
        return Number(new URL(address).port)
    }

    const control = (client, address) => {
        let greeted = false
        let known = false
        const send = message => client.send(JSON.stringify(message))
        client.on('close', () => followers.forEach(tells => tells.delete(client.tell)))
        client.on('message', async data => {
            const {id, type, uri, payload = {}} = JSON.parse(data.toString())
            const command = uri?.replace('ssap://', '')
            tv.requests.push(command || type)
            if (type === 'hello') {
                greeted = true
                return send({type: 'hello', id, payload: {
                    protocolVersion: 1, deviceType: 'tv', deviceOS: 'webOS', deviceOSVersion: version, deviceOSReleaseVersion: version,
                    deviceUUID: tv.uuid, pairingTypes: ['PIN', 'PROMPT', 'COMBINED']
                }})
            }
            if (type === 'register' && greeted) {
                tv.registrations.push(payload)
                if (tv.booting) {
                    return send({type: 'error', id, error: '503 not ready'})
                }
                let key = payload['client-key']
                if (!keys.has(key)) {
                    tv.prompts += 1
                    send({type: 'response', id, payload: {pairingType: 'PROMPT', returnValue: true}})
                    await sleep(30)
                    if (tv.answer === 'ignore') {
                        return
                    }
                    if (tv.answer === 'refuse') {
                        return send({type: 'error', id, error: '403 User rejected pairing', payload: ''})
                    }
                    key = randomUUID().replaceAll('-', '')
                    keys.add(key)
                }
                known = true
                return send({type: 'registered', id, payload: {'client-key': key}})
            }
            if (!known && command !== 'system/getSystemInfo') {
                return send({type: 'error', id, error: '401 insufficient permissions (not registered)', payload: {}})
            }
            const value = values[command] || (commands[command] && (() => commands[command](payload, address)))
            if (!value || missing.includes(command)) {
                return send({type: 'error', id, error: '404 no such service or method', payload: {}})
            }
            const tell = () => send({type: 'response', id, payload: {
                returnValue: true, ...type === 'subscribe' ? {subscribed: true} : {}, ...value()
            }})
            if (type === 'subscribe') {
                followers.set(command, (followers.get(command) || new Set()).add(tell))
                client.on('close', () => followers.get(command).delete(tell))
            }
            tell()
        })
    }

    const ports = {secure: 9, plain: 9}
    if (secure) {
        ports.secure = await serve(https.createServer(await makeCertificate(folder)), 'wss', port)
    }
    else {
        ports.plain = await serve(http.createServer(), 'ws', port)
    }

    // Developer Mode
    const makeKey = () => generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: {type: 'pkcs1', format: 'pem'},
        privateKeyEncoding: {type: 'pkcs1', format: 'pem', cipher: 'aes-128-cbc', passphrase: tv.passphrase}
    })
    let login = makeKey()
    tv.renewDeveloperMode = (newPassphrase = tv.passphrase) => {
        tv.passphrase = newPassphrase
        login = makeKey()
        tv.keyFetches = 0
    }
    tv.keyFetches = 0
    const keyServer = http.createServer((request, response) => {
        const found = request.url === '/webos_rsa'
        tv.keyFetches += found ? 1 : 0
        response.writeHead(found ? 200 : 404).end(found ? login.privateKey : '')
    })
    ports.key = developer ? await listen(keyServer) : 9
    servers.push(keyServer)

    const {createPublicKey} = await import('node:crypto')
    const ssh = net.createServer({allowHalfOpen: true}, socket => {
        socket.on('error', () => {})
        const lines = createInterface({input: socket})
        // Waited for from the start: a short upload can be over before the key below has been read.
        const received = new Promise(resolve => lines.once('close', resolve))
        lines.once('line', async line => {
            const args = JSON.parse(line)
            const command = args.at(-1)
            const answerWith = message => socket.write(`${JSON.stringify(message)}\n`)
            const own = await readFile(sshPath(args, 'IdentityFile'), 'utf8')
            if (createPublicKey(own).export({type: 'pkcs1', format: 'pem'}) !== login.publicKey) {
                return answerWith({err: 'prisoner@127.0.0.1: Permission denied (publickey).\n', exit: 255})
            }
            tv.commands.push(command)
            tv.sshArguments = args
            const file = /^\/bin\/cat > (\S+)$/.exec(command)?.[1]
            if (file) {
                await received
                tv.uploads.push(file)
                return answerWith({exit: 0})
            }
            const [, method, json] = /luna-send-pub -i luna:\/\/com\.webos\.appInstallService\/dev\/(\w+) '(.*)'$/.exec(command) || []
            if (!method) {
                return answerWith({exit: 0})
            }
            const {id, ipkUrl} = JSON.parse(json)
            answerWith({out: '{"returnValue":true}\n'})
            await sleep(20)
            if (method === 'install') {
                const failure = tv.installFailure || (tv.uploads.includes(ipkUrl) ? '' : 'FAILED_NO_FILE')
                if (failure) {
                    return answerWith({out: `{"details":{"state":"install failed","errorCode":${failure === 'space' ? -5 : -1},"reason":"${failure}"}}\n`})
                }
                installed.set(tv.nextApp, `Installed ${tv.nextApp}`)
                // A long answer is spread over lines and arrives in pieces.
                answerWith({out: '{"details":{"state":"installing"},\n'})
                answerWith({out: '"id":"com.ares.defaultName"}\n{"details":{"packageId":'})
                await sleep(20)
                answerWith({out: `"${tv.nextApp}","state":"installed"}}\n`})
            }
            else {
                const had = installed.delete(id)
                answerWith({out: `${JSON.stringify({details: had ?
                    {state: 'removed', packageId: id} :
                    {state: 'FAILED', reason: 'FAILED_REMOVE'}})}\n`})
            }
        })
    })
    servers.push(ssh)
    const tool = join(folder, 'ssh')
    await writeFile(tool, sshTool(await listen(ssh)))
    await chmod(tool, 0o755)

    return Object.assign(tv, {
        ports,
        disconnect: () => sockets.clients.forEach(client => client.terminate()),
        connections: () => sockets.clients.size,
        stop: async() => {
            sockets.clients.forEach(client => client.terminate())
            for (const server of servers) {
                server.close()
                server.closeAllConnections?.()
            }
            await rm(folder, {recursive: true, force: true})
        }
    })
}
