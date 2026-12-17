#!/usr/bin/env node
// Mercury's iOS tunnel LaunchDaemon (installed by scripts/ios-tunnel.sh).
//
// Runs appium-ios-remotexpc's tunnel-creation script and recreates its tunnels
// when a device worker asks for it. A tunnel can go stale without its forwarder
// exiting: the device then resets every connection into it, so the native
// screen stream fails until the tunnels are recreated, which needs root.
//
// POST http://127.0.0.1:42315/restart {"udid": "...", "reason": "..."}
//   202 {restartedAt}  tunnels are being recreated
//   429 {restartedAt}  they were recreated less than the cooldown ago
//
// Only Node.js built-ins: this file is copied alone next to node_modules.

import {spawn} from 'node:child_process'
import http from 'node:http'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

const TUNNEL_SCRIPT = join(dirname(fileURLToPath(import.meta.url)),
    'node_modules/appium-ios-remotexpc/scripts/tunnel-creation.mjs')
const CONTROL_PORT = Number(process.env.MERCURY_TUNNEL_CONTROL_PORT) || 42315
const RESTART_COOLDOWN_MS = Number(process.env.MERCURY_TUNNEL_RESTART_COOLDOWN_MS) || 120000
const STOP_TIMEOUT_MS = 10000

let child = null
let restarting = false
let stopping = false
let lastRestartAt = 0

const log = message => console.log(`${new Date().toISOString()} mercury-ios-tunnel ${message}`)

function startTunnels() {
    // --reconnect-retries 0: recreate a tunnel whose forwarder died, for as long as the device is attached
    // launchd sets PATH to the installed Node directory and system paths.
    // Homebrew removes the versioned process.execPath during upgrades.
    child = spawn('node', [TUNNEL_SCRIPT, '--watch-devices', '--reconnect-retries', '0'], {stdio: 'inherit'})
    child.on('error', error => log(`tunnel-creation error: ${error.message}`))
    // close also fires after a failed spawn, which has no exit event.
    child.once('close', (code, signal) => {
        child = null
        if (stopping) {
            process.exit(0)
        }
        const delay = restarting ? 1000 : 5000
        if (!restarting) {
            log(`tunnel-creation exited (${code ?? signal}); starting it again in ${delay / 1000} s`)
        }
        restarting = false
        setTimeout(startTunnels, delay)
    })
}

function stopChild(target) {
    target.kill('SIGTERM')
    setTimeout(() => {
        if (target.exitCode === null && target.signalCode === null) {
            target.kill('SIGKILL')
        }
    }, STOP_TIMEOUT_MS).unref()
}

function restartTunnels(request) {
    const now = Date.now()
    if (restarting || now - lastRestartAt < RESTART_COOLDOWN_MS) {
        return {status: 429, restartedAt: lastRestartAt}
    }
    lastRestartAt = now
    log(`recreating tunnels for ${request.udid || 'a device'}: ${request.reason || 'requested'}`)
    if (child) {
        restarting = true
        stopChild(child)
    }
    return {status: 202, restartedAt: now}
}

const server = http.createServer((req, res) => {
    const reply = (status, body) => {
        res.writeHead(status, {'content-type': 'application/json'})
        res.end(JSON.stringify(body))
    }
    if (req.method !== 'POST' || req.url !== '/restart') {
        reply(404, {error: 'Not found'})
        return
    }
    let body = ''
    req.setEncoding('utf8')
    req.on('data', chunk => {
        body += chunk
        if (body.length > 4096) {
            req.destroy()
        }
    })
    req.on('end', () => {
        let request = {}
        try {
            request = body ? JSON.parse(body) : {}
        }
        catch {
            reply(400, {error: 'Invalid JSON'})
            return
        }
        const {status, restartedAt} = restartTunnels({
            udid: String(request.udid || '').slice(0, 64),
            reason: String(request.reason || '').slice(0, 300)
        })
        reply(status, {restartedAt})
    })
})

server.on('error', error => log(`control server error: ${error.message}`))
server.listen(CONTROL_PORT, '127.0.0.1')

for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => {
        stopping = true
        server.close()
        if (!child) {
            process.exit(0)
        }
        stopChild(child)
    })
}

startTunnels()
