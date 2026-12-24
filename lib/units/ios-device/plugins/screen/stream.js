// @ts-nocheck
import syrup from '@devicefarmer/stf-syrup'
import {WebSocketServer} from 'ws'
import logger from '../../../../util/logger.js'
import group from '../../../base-device/plugins/group.js'
import {decodeUntrusted} from '../../../../util/jwtutil.js'
import {NoGroupError} from '../../../../util/grouputil.js'
import lifecycle from '../../../../util/lifecycle.js'
import {v4 as uuidv4} from 'uuid'
import H264WebRtcTransport from '../../../device/plugins/screen/webrtc.js'
import NativeCapture from './native-capture-process.js'
import {IdbCapture} from '../native/idb.js'
import {authorizeIosScreen} from './authorize-screen.js'
import automation from '../wda/automation.js'
import {SystemAlerts} from '../native/system-alert.js'
import {createLockTeller} from './lock-teller.js'
import {NATIVE_STREAM_NO_TUNNEL} from '../util/ios-tunnel-control.js'

/** What the page can explain to its user about a stream that does not start. */
export const failureReason = error => {
    if (error.code === NATIVE_STREAM_NO_TUNNEL) {
        return 'no_tunnel'
    }
    // iOS gives its screen to nobody during a call. The library leaves the number only in its text.
    return /CoreDeviceError 9022\b/.test(error.message) ? 'call_in_progress' : 'capture_failed'
}

export default syrup.serial()
    .dependency(group)
    .dependency(automation)
    .define(function(options, group, runner) {
        const log = logger.createLogger('ios-device:screen')
        const wss = new WebSocketServer({port: options.screenPort})
        const webRtcTransport = new H264WebRtcTransport(options, {
            H264Capture: options.isSimulator ? IdbCapture : NativeCapture
        }, {
            platform: 'iOS',
            streamIdPrefix: 'ios',
            failureReason,
            captureOptions: {
                nativeOnly: true,
                serial: options.serial,
                tv: options.tv,
                idb: options.isSimulator ? options.nativeDevice : undefined,
                screenTurned: () => poll(),
                nativeFrameRate: Number(options.screenMirrorFrameRate) || 30,
                nativeBitrate: Number(options.screenNativeBitrate) || 4000000
            }
        })
        const viewers = new Set()
        // Physical iOS 27 devices only: the stream of a simulator or an Apple TV shows its alerts.
        const systemAlerts = options.isSimulator || options.tv ? null : new SystemAlerts(runner, {
            onChange: state => {
                const message = JSON.stringify({type: 'system_alert', ...state})
                for (const ws of viewers) {
                    if (ws.readyState === ws.OPEN) {
                        ws.send(message)
                    }
                }
            }
        })
        const handleSystemAlert = message => {
            if (!systemAlerts || !message.startsWith('{"type":"system_alert')) {
                return false
            }
            let request
            try {
                request = JSON.parse(message)
            }
            catch {
                return false
            }
            if (request.type === 'system_alert_check') {
                systemAlerts.check().catch(error => log.warn('System alert check failed: %s', error.message))
                return true
            }
            if (request.type === 'system_alert_press') {
                systemAlerts.press(request.name).catch(error => log.warn('System alert press failed: %s', error.message))
                return true
            }
            return false
        }
        options.warmInput = async() => {
            if (viewers.size) {
                await options.control.warm().catch(error => log.warn('Input warmup failed: %s', error.message))
            }
        }
        let polling = false
        let lastProbeError = ''
        const poll = async() => {
            if (polling || !viewers.size) {
                return
            }
            polling = true
            try {
                const {rotation, asleep = false} = await options.refreshDisplay()
                lastProbeError = ''
                for (const ws of viewers) {
                    if (ws.readyState !== ws.OPEN) {
                        continue
                    }
                    if (ws.rotation !== rotation) {
                        ws.rotation = rotation
                        ws.send(JSON.stringify({type: 'orientation', rotation}))
                    }
                    ws.tellLock ??= createLockTeller(ws, options)
                    ws.tellLock(asleep)
                }
            }
            catch (error) {
                // The probe runs every second; say a lasting failure once, not once a second.
                if (error.message !== lastProbeError) {
                    log.warn('Display probe failed: %s', error.message)
                }
                lastProbeError = error.message
            }
            finally {
                polling = false
            }
        }
        const orientationTimer = setInterval(poll, 1000)
        // Ping/pong heartbeat to detect stale connections
        const PING_INTERVAL_MS = 30000
        const pingIntervalTimer = setInterval(() => {
            wss.clients.forEach((ws) => {
                if (ws.isAlive === false) {
                    log.warn('WebSocket client did not respond to ping, terminating')
                    return ws.terminate()
                }
                ws.isAlive = false
                ws.ping()
            })
        }, PING_INTERVAL_MS)

        wss.on('close', () => {
            clearInterval(pingIntervalTimer)
            clearInterval(orientationTimer)
        })
        lifecycle.observe(() => wss.close())
        lifecycle.observe(() => webRtcTransport.close())
        group.on('leave', () => {
            systemAlerts?.reset().catch(error => log.warn('System alert reset failed: %s', error.message))
            for (const ws of wss.clients) {
                ws.close(1000, 'Device released')
            }
        })
        wss.on('connection', async(ws, req) => {
            const id = uuidv4()
            // A network error can arrive before the asynchronous owner check ends.
            ws.on('error', () => ws.terminate())
            ws.isAlive = true
            ws.on('pong', () => {
                ws.isAlive = true
            })
            // Extract token from WebSocket subprotocols
            const token = ws.protocol.substring('access_token.'.length)
            const user = decodeUntrusted(token, options.secret)

            if (!token || !user) {
                log.warn('WebSocket connection attempt without token from %s', req.socket.remoteAddress)
                ws.send(JSON.stringify({
                    type: 'auth_error',
                    message: 'Authentication token required'
                }))
                ws.close(1008, 'Authentication token required')
                return
            }

            let authed = false
            try {
                authed = await authorizeIosScreen({
                    group,
                    email: user.email,
                    isOpen: () => ws.readyState === ws.OPEN
                })
            }
            catch (err) {
                if (err instanceof NoGroupError) {
                    log.info('Screen closed without an active reservation for %s', options.serial)
                    if (ws.readyState === ws.OPEN) {
                        ws.close(1000, 'Device released')
                    }
                    return
                }
                log.error('WebSocket authentication error for device %s: %s', options.serial, err.message)
                if (ws.readyState === ws.OPEN) {
                    const denied = err.code === 1008
                    ws.send(JSON.stringify({
                        type: 'auth_error',
                        message: denied ? 'Device used by another user' : 'iOS control service is recovering; please retry shortly'
                    }), () => {})
                    ws.close(denied ? 1008 : 1013, denied ? 'Authentication failed' : 'iOS control service is recovering')
                }
                return
            }

            if (!authed) {
                return
            }
            log.info('WebSocket authenticated for device %s', options.serial)

            ws.send(JSON.stringify({
                type: 'auth_success',
                message: 'Authentication successful',
                webrtc: webRtcTransport.enabled,
                websocketH264: true,
                mjpeg: false,
                systemAlerts: Boolean(systemAlerts),
                webrtcConfig: webRtcTransport.enabled ? webRtcTransport.clientConfig : undefined
            }))

            viewers.add(ws)
            if (viewers.size === 1) {
                options.warmInput?.()
            }
            poll()
            webRtcTransport.monitor(ws, () => {})
            ws.on('message', async(data, isBinary) => {
                if (isBinary || !viewers.has(ws)) {
                    return
                }
                try {
                    const message = String(data)
                    if (handleSystemAlert(message)) {
                        return
                    }
                    const handled = await webRtcTransport.handleMessage(id, ws, message)
                    if (!handled && message === 'on') {
                        ws.close(1003, 'iOS requires WebRTC or H.264')
                    }
                }
                catch (error) {
                    log.warn('Stream failed: %s', error.message)
                    if (ws.readyState === ws.OPEN) {
                        ws.send(JSON.stringify({type: 'webrtc_error', message: 'Unable to start native iOS stream'}))
                    }
                }
            })
            ws.once('close', () => {
                viewers.delete(ws)
                if (!viewers.size && !group.isAutomation()) {
                    options.releaseInput()
                }
                webRtcTransport.removeWebSocketClient(id)
                webRtcTransport.removePeer(id).catch(error => log.warn('Peer cleanup failed: %s', error.message))
            })
        })
        return webRtcTransport
    })
