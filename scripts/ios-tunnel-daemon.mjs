#!/usr/bin/env node
// Mercury's iOS tunnel LaunchDaemon (installed by scripts/ios-tunnel.sh).
//
// Runs appium-ios-remotexpc's tunnel-creation script for devices on a cable and
// mercury-appletv-tunnel.mjs for Apple TVs, and recreates their tunnels when a
// device worker asks for it. A tunnel can go stale without its forwarder
// exiting: the device then resets every connection into it, so the native
// screen stream fails until the tunnel is recreated, which needs root.
//
// POST http://127.0.0.1:42315/restart {"udid": "...", "reason": "..."}
//   202 {restartedAt}  the tunnel is being recreated, and with it those of all
//                      other devices on a cable; an Apple TV has one of its own
//   429 {restartedAt}  that happened less than the cooldown ago
//
// Only Node.js built-ins: this file is copied alone next to node_modules.

import {spawn, spawnSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import http from 'node:http'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const TUNNEL_SCRIPT = join(HERE, 'node_modules/appium-ios-remotexpc/scripts/tunnel-creation.mjs')
const APPLE_TV_SCRIPT = join(HERE, 'mercury-appletv-tunnel.mjs')
const CONTROL_PORT = Number(process.env.MERCURY_TUNNEL_CONTROL_PORT) || 42315
const RESTART_COOLDOWN_MS = Number(process.env.MERCURY_TUNNEL_RESTART_COOLDOWN_MS) || 120000
const STOP_TIMEOUT_MS = 10000

let child = null
let appleTvChild = null
let restarting = false
let stopping = false
// UDIDs of the paired Apple TVs, from their script.
let appleTvs = []
// By UDID for an Apple TV; the devices on a cable share one.
const lastRestartAt = new Map()

const log = message => console.log(`${new Date().toISOString()} mercury-ios-tunnel ${message}`)

function exitWhenStopped() {
    if (!child && !appleTvChild) {
        process.exit(0)
    }
}

function startTunnels() {
    if (stopping) {
        return
    }
    // --reconnect-retries 0: recreate a tunnel whose forwarder died, for as long as the device is attached
    // launchd sets PATH to the installed Node directory and system paths.
    // Homebrew removes the versioned process.execPath during upgrades.
    child = spawn('node', [TUNNEL_SCRIPT, '--watch-devices', '--reconnect-retries', '0'], {stdio: 'inherit'})
    child.on('error', error => log(`tunnel-creation error: ${error.message}`))
    // close also fires after a failed spawn, which has no exit event.
    child.once('close', (code, signal) => {
        child = null
        if (stopping) {
            exitWhenStopped()
            return
        }
        const delay = restarting ? 1000 : 5000
        if (!restarting) {
            log(`tunnel-creation exited (${code ?? signal}); starting it again in ${delay / 1000} s`)
        }
        restarting = false
        setTimeout(startTunnels, delay)
    })
}

function startAppleTvTunnels() {
    if (stopping) {
        return
    }
    appleTvChild = spawn('node', [APPLE_TV_SCRIPT], {
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
        // The library asks Xcode's devicectl about the devices it finds. It works without the
        // answer, and as root devicectl could leave files in the user's home that only root can change.
        env: {...process.env, DEVELOPER_DIR: '/var/empty'}
    })
    appleTvChild.on('error', error => log(`Apple TV tunnel error: ${error.message}`))
    appleTvChild.on('message', message => {
        appleTvs = message?.appleTvs || []
    })
    appleTvChild.once('close', (code, signal) => {
        appleTvChild = null
        // It pauses macOS' device daemon while it connects. One killed right then would leave
        // Xcode without devices; a daemon that is not paused ignores this.
        spawnSync('pkill', ['-CONT', '-x', 'remoted'], {stdio: 'ignore'})
        if (stopping) {
            exitWhenStopped()
            return
        }
        log(`Apple TV tunnels exited (${code ?? signal}); starting them again in 5 s`)
        setTimeout(startAppleTvTunnels, 5000)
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
    const isAppleTv = appleTvs.includes(request.udid)
    const key = isAppleTv ? request.udid : 'cable'
    const last = lastRestartAt.get(key) || 0
    if ((restarting && !isAppleTv) || now - last < RESTART_COOLDOWN_MS) {
        return {status: 429, restartedAt: last}
    }
    lastRestartAt.set(key, now)
    log(`recreating ${isAppleTv ? 'the tunnel' : 'tunnels'} for ${request.udid || 'a device'}: ${request.reason || 'requested'}`)
    if (isAppleTv) {
        // Without the script there is no tunnel either; it makes a new one when it is back.
        appleTvChild?.send({restart: request.udid})
    }
    else if (child) {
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
        for (const target of [child, appleTvChild]) {
            if (target) {
                stopChild(target)
            }
        }
        exitWhenStopped()
    })
}

startTunnels()
if (existsSync(APPLE_TV_SCRIPT)) {
    startAppleTvTunnels()
}
