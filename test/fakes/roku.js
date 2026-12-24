import {createHash, randomBytes} from 'node:crypto'
import {once} from 'node:events'
import http from 'node:http'
import net from 'node:net'

const md5 = text => createHash('md5').update(text).digest('hex')

const listen = async(server, port = 0) => {
    server.listen(port, '127.0.0.1')
    await once(server, 'listening')
    return server.address().port
}

const readBody = async request => {
    const chunks = []
    for await (const chunk of request) {
        chunks.push(chunk)
    }
    return Buffer.concat(chunks)
}

const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')

/** The fields of a multipart form, as text. */
const readForm = (request, body) => {
    const [, boundary] = /boundary=(.+)$/.exec(request.headers['content-type'] || '') || []
    const fields = {}
    for (const part of body.toString('latin1').split(`--${boundary}`).slice(1, -1)) {
        const end = part.indexOf('\r\n\r\n')
        const [, name] = /name="([^"]*)"/.exec(part.slice(0, end)) || []
        fields[name] = part.slice(end + 4, -2)
    }
    return fields
}

/**
 * A Roku: its control port, the developer page behind digest login, and the log of the app under test.
 * The answers have the form the open source clients for these devices expect.
 */
export const startFakeRoku = async({
    serial = 'X004000AAAAA',
    version = '15.1.4',
    info = {},
    apps = {12: 'Netflix', 13: 'Prime Video & More'},
    password = 'secret',
    developer = true,
    // Settings > System > Advanced system settings > Control by mobile apps > Network access
    access = 'enabled',
    port = 0
} = {}) => {
    const presses = []
    const launches = []
    const installed = new Map(Object.entries(apps))
    const roku = {
        presses, launches, installed, front: '', power: 'PowerOn', access, picture: Buffer.from([0xff, 0xd8, 0xff, 1]),
        logins: 0, pictures: 0, restarts: 0, archive: null, serial, password
    }

    const control = http.createServer((request, response) => {
        const {pathname, search} = new URL(request.url, 'http://roku')
        const path = decodeURIComponent(pathname)
        const send = (status, body = '') => {
            response.writeHead(status, {'Content-Type': 'text/xml; charset="utf-8"', Server: 'Roku/15.1.4 UPnP/1.0 Roku/15.1.4'})
            response.end(body)
        }
        if (roku.access === 'disabled') {
            return send(403)
        }
        if (request.method === 'GET' && path === '/query/device-info') {
            const fields = {
                'serial-number': roku.serial, 'vendor-name': 'Roku', 'model-name': 'Roku Ultra', 'model-number': '4802X',
                'is-tv': 'false', 'ui-resolution': '1080p', 'wifi-mac': 'aa:bb:cc:00:00:01', 'ethernet-mac': 'aa:bb:cc:00:00:02',
                'network-type': 'ethernet', 'friendly-model-name': 'Roku Ultra', 'user-device-name': 'Test <room> & lab',
                'software-version': version, 'power-mode': roku.power, 'developer-enabled': String(developer),
                'ecp-setting-mode': roku.access, ...info
            }
            return send(200, `<?xml version="1.0" encoding="UTF-8" ?>\n<device-info>\n${
                Object.entries(fields).map(([name, value]) => `\t<${name}>${escape(value)}</${name}>`).join('\n')
            }\n</device-info>\n`)
        }
        if (request.method === 'GET' && path === '/query/apps') {
            return send(200, `<?xml version="1.0" encoding="UTF-8" ?>\n<apps>\n${
                [...installed].map(([id, name]) => `\t<app id="${id}" type="appl" version="5.1.98">${escape(name)}</app>`).join('\n')
            }\n</apps>\n`)
        }
        if (request.method === 'GET' && path === '/query/active-app') {
            return send(200, `<?xml version="1.0" encoding="UTF-8" ?>\n<active-app>\n\t<app${
                roku.front ? ` id="${roku.front}" type="appl" version="5.1.98"` : ''
            }>${roku.front ? escape(installed.get(roku.front)) : 'Roku'}</app>\n</active-app>\n`)
        }
        if (roku.access === 'limited') {
            return send(403, 'ECP command not allowed in Limited mode')
        }
        if (request.method === 'POST' && path.startsWith('/keypress/')) {
            const key = path.slice('/keypress/'.length)
            presses.push(key)
            if (key === 'Home') {
                roku.front = ''
            }
            if (key === 'PowerOn') {
                roku.power = 'PowerOn'
            }
            return send(200)
        }
        if (request.method === 'POST' && path.startsWith('/launch/')) {
            const id = path.slice('/launch/'.length)
            if (!installed.has(id)) {
                return send(404)
            }
            launches.push(id + search)
            roku.front = id
            return send(200)
        }
        send(404)
    })

    let nonce = ''
    const page = messages => `<html><body><script>\nvar params = JSON.parse('${
        JSON.stringify({messages, metadata: {}, packages: []}).replaceAll('\\', '\\\\').replaceAll('\'', '\\\'')
    }');\n</script></body></html>`
    const say = (type, text) => page([{text, text_type: 'text', type}])

    const developerPage = http.createServer(async(request, response) => {
        const body = await readBody(request)
        const send = (status, content = '', headers = {}) => {
            response.writeHead(status, headers)
            response.end(content)
        }
        const login = Object.fromEntries([...(request.headers.authorization || '').matchAll(/(\w+)="?([^",]+)"?/g)]
            .map(([, name, value]) => [name, value]))
        const expected = md5([
            md5(`rokudev:rokudev:${roku.password}`), nonce, login.nc, login.cnonce, 'auth', md5(`${request.method}:${request.url}`)
        ].join(':'))
        if (!nonce || login.nonce !== nonce || login.response !== expected) {
            nonce = randomBytes(16).toString('hex')
            roku.logins += 1
            return send(401, '', {'WWW-Authenticate': `Digest qop="auth", realm="rokudev", nonce="${nonce}"`})
        }

        const {pathname} = new URL(request.url, 'http://roku')
        const form = request.method === 'POST' ? readForm(request, body) : {}
        if (pathname === '/plugin_install' && form.mysubmit === 'Delete') {
            const had = installed.delete('dev')
            roku.front = ''
            return send(200, say(had ? 'success' : 'error', had ? 'Delete Succeeded.' : 'Delete Failed: No such file or directory.'))
        }
        if (pathname === '/plugin_install' && form.mysubmit) {
            if (form.mysubmit === 'Replace' && roku.nothingToReplace) {
                roku.nothingToReplace = false
                return send(200, say('error', 'Replace Failure: nothing installed.'))
            }
            if (!form.archive.startsWith('PK')) {
                return send(200, say('error', 'Install Failure: Invalid or corrupt zip.'))
            }
            if (form.archive === roku.archive) {
                return send(200, say('success', 'Identical to previous version -- not replacing.'))
            }
            roku.archive = form.archive
            installed.set('dev', 'My "test" app')
            if (form.dev_autolaunch !== '0') {
                roku.front = 'dev'
            }
            return send(200, say('success', 'Install Success.'))
        }
        if (pathname === '/plugin_install') {
            return send(200, page([]))
        }
        if (pathname === '/plugin_inspect' && form.mysubmit === 'Screenshot') {
            roku.pictures += 1
            return send(200, roku.front === 'dev' ?
                `${say('success', 'Screenshot ok')}<img src="pkgs/dev.jpg?time=${roku.pictures}">` :
                say('error', 'Screenshot failed: no dev app is running.'))
        }
        if (pathname === '/pkgs/dev.jpg') {
            return send(200, roku.picture, {'Content-Type': 'image/jpeg'})
        }
        if (pathname === '/plugin_swup' && form.mysubmit === 'Reboot') {
            roku.restarts += 1
            return send(200, say('success', 'Rebooting.'))
        }
        send(404)
    })

    const readers = new Set()
    const log = net.createServer(socket => {
        socket.on('error', () => {})
        socket.on('close', () => readers.delete(socket))
        readers.add(socket)
    })

    const ports = {control: await listen(control, port), log: await listen(log)}
    ports.developer = developer ? await listen(developerPage) : 9
    return Object.assign(roku, {
        ports,
        print: line => readers.forEach(socket => socket.write(`${line}\r\n`)),
        readers: () => readers.size,
        stop: () => {
            readers.forEach(socket => socket.destroy())
            for (const server of [control, developerPage]) {
                server.close()
                server.closeAllConnections()
            }
            log.close()
        }
    })
}
