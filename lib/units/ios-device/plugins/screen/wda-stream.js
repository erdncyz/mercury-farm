// @ts-nocheck
// Manual screen for physical devices below iOS 27 and Apple TVs (see wda/manual.js):
// WebRTC or H.264 from IosScreenCapture with the WDA MJPEG stream as the fallback.
import syrup from '@devicefarmer/stf-syrup'
import {WebSocketServer} from 'ws'
import {Writable} from 'stream'
import MjpegConsumer from 'mjpeg-consumer'
import request from 'postman-request'
import logger from '../../../../util/logger.js'
import * as iosutil from '../util/iosutil.js'
import solo from '../../../base-device/plugins/solo.js'
import devicenotifier from '../devicenotifier.js'
import wdaClient from '../wda/client.js'
import {lacksNativeStream} from '../wda/manual.js'
import {createLockTeller} from './lock-teller.js'
import push from '../../../base-device/support/push.js'
import group from '../../../base-device/plugins/group.js'
import {decodeUntrusted} from '../../../../util/jwtutil.js'
import {NoGroupError} from '../../../../util/grouputil.js'
import lifecycle from '../../../../util/lifecycle.js'
import {v4 as uuidv4} from 'uuid'
import H264WebRtcTransport from '../../../device/plugins/screen/webrtc.js'
import IosScreenCapture from './screen-capture.js'
import {closeSharedMirrorProcesses} from './avcapture-h264-capture.js'
import {authorizeIosScreen, trackIosViewers} from './authorize-screen.js'

const LOCK_CHECK_MS = 1000

export default syrup.serial()
    .dependency(solo)
    .dependency(devicenotifier)
    .dependency(wdaClient)
    .dependency(push)
    .dependency(group)
    .define(function(options, solo, notifier, WdaClient, push, group) {
        const log = logger.createLogger('ios-device:wda-screen')
        const wss = new WebSocketServer({port: options.screenPort})
        let url = iosutil.getUri(options.wdaHost, options.mjpegPort)
        const targetFps = Math.max(1, Number(options.screenFrameRate || 15))
        const webRtcTransport = new H264WebRtcTransport(options, {H264Capture: IosScreenCapture}, {
            platform: 'iOS',
            streamIdPrefix: 'ios',
            captureOptions: {
                url,
                serial: options.serial,
                isSimulator: Boolean(options.isSimulator),
                foldable: Boolean(options.foldable),
                frameRate: targetFps,
                captureMode: options.screenCaptureMode,
                lacksNativeStream: lacksNativeStream(options.deviceInfo),
                avCaptureFrameRate: Number(options.screenMirrorFrameRate) || 30,
                nativeFrameRate: Number(options.screenMirrorFrameRate) || 30,
                nativeBitrate: Number(options.screenNativeBitrate) || 4000000,
                avCaptureDeviceName: options.deviceInfo?.name,
                stallTimeoutMs: Math.max(3000, Number(process.env.IOS_SCREEN_STALL_TIMEOUT_MS || 5000)),
                recoverScreenCapture: reason => WdaClient.recoverScreenCapture(reason)
            }
        })
        options.pauseScreenCapture = () => webRtcTransport.pauseCapture()
        options.resumeScreenCapture = () => webRtcTransport.resumeCapture()
        options.reopenScreenCapture = () => webRtcTransport.capture?.reopen?.()
        // Per-user override from Settings > General; '' falls back to the provider default.
        options.setScreenCaptureMode = (mode) => {
            // The other sources do not know Apple TV.
            const captureMode = options.tv ? options.screenCaptureMode : mode || options.screenCaptureMode
            if (webRtcTransport.captureOptions.captureMode === captureMode) {
                return
            }
            log.info('iOS screen capture mode for %s is now %s', options.serial, captureMode)
            webRtcTransport.updateCaptureOptions({captureMode})
        }
        const jpegViewers = new Map()
        const maxBufferedBytes = 512 * 1024

        // Ping/pong heartbeat to detect stale connections
        const PING_INTERVAL_MS = 30000
        const PONG_TIMEOUT_MS = 10000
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
        })
        lifecycle.observe(() => wss.close())
        lifecycle.observe(() => webRtcTransport.close())
        lifecycle.observe(() => closeSharedMirrorProcesses())

        const addViewer = trackIosViewers(group, WdaClient, options)
        group.on('leave', () => {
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
            let removeViewer
            try {
                authed = await authorizeIosScreen({
                    group,
                    email: user.email,
                    startSession: () => {
                        removeViewer = addViewer()
                        return WdaClient.startSession()
                    },
                    isOpen: () => ws.readyState === ws.OPEN
                })
            }
            catch (err) {
                removeViewer?.()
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
                removeViewer?.()
                return
            }
            log.info('WebSocket authenticated for device %s', options.serial)

            ws.send(JSON.stringify({
                type: 'auth_success',
                message: 'Authentication successful',
                webrtc: webRtcTransport.enabled,
                websocketH264: webRtcTransport.enabled,
                webrtcConfig: webRtcTransport.enabled ? webRtcTransport.clientConfig : undefined
            }))

            const tellLock = createLockTeller(ws, options)
            let lockCheckedAt = 0
            const checkLock = async() => {
                if (Date.now() - lockCheckedAt < LOCK_CHECK_MS) {
                    return
                }
                lockCheckedAt = Date.now()
                const locked = await WdaClient.isLocked()
                if (locked !== null) {
                    tellLock(locked)
                }
            }

            // Orientation polling for auto-rotation detection (e.g. YouTube fullscreen)
            // Send an initial orientation even if WDA already knows it on reconnect.
            let lastPolledRotation = null
            let isOrientationPolling = false
            const pollOrientation = async() => {
                if (!authed || ws.readyState !== ws.OPEN || !WdaClient.sessionId ||
                    WdaClient.isGestureActive?.() || WdaClient.screenRecoveryPromise) {
                    return
                }

                // Skip if previous poll is still in-flight (prevents pileup when WDA is busy)
                if (isOrientationPolling) {
                    return
                }

                isOrientationPolling = true
                try {
                    if (!options.tv) {
                        await checkLock()
                    }
                    let degrees = await WdaClient.foldableRotation()
                    if (degrees === null) {
                        await WdaClient.getOrientation()
                        degrees = iosutil.orientationToDegrees(WdaClient.orientation)
                    }

                    if (typeof degrees === 'number' && degrees !== lastPolledRotation) {
                        log.important('Orientation changed: %d -> %d, sending to client', lastPolledRotation, degrees)
                        lastPolledRotation = degrees
                        ws.send(JSON.stringify({
                            type: 'orientation',
                            rotation: degrees
                        }))
                    }
                }
                catch (err) {
                    // Ignore polling errors
                }
                finally {
                    isOrientationPolling = false
                }
            }
            let orientationPollTimer = null
            if (options.tv) {
                ws.send(JSON.stringify({type: 'orientation', rotation: 0}))
            }
            else {
                pollOrientation()
                orientationPollTimer = setInterval(pollOrientation, options.foldable ? 5000 : 400)
            }

            let lastFrameSentAt = 0
            // Wait for an explicit `on` before opening the MJPEG fallback.
            // WebRTC clients negotiate H.264 on the same socket and must not
            // briefly create a second WDA screenshot broadcaster first.
            let streamPaused = true
            const network = webRtcTransport.monitor(ws, () => {
                if (streamPaused && webRtcTransport.capture?.source !== 'mjpeg') {
                    return
                }
                const viewers = [...jpegViewers.values()]
                if (webRtcTransport.capture?.source === 'mjpeg') {
                    for (const socket of webRtcTransport.webSocketClients.values()) {
                        viewers.push(webRtcTransport.quality.get(socket))
                    }
                    for (const peer of webRtcTransport.peers.values()) {
                        viewers.push(webRtcTransport.quality.get(peer.ws))
                    }
                }
                if (!viewers.includes(network)) {
                    return
                }
                const best = viewers.reduce((a, b) => b && b.level > a.level ? b : a, network).profile
                const settings = WdaClient.runtimeSettings
                if (settings.wdaMjpegQuality !== best.quality || settings.wdaMjpegScaling !== best.scale) {
                    WdaClient.updateRuntimeSettings({wdaMjpegQuality: best.quality, wdaMjpegScaling: best.scale})
                }
            })
            let scalingDebounceTimer = null
            let frameStream = null
            let pendingFrameStream = null
            let consumer = null
            let mjpegStartGeneration = 0
            let mjpegStarting = false

            const pickScalingForViewport = (width, height) => {
                const maxDim = Math.max(width, height)
                if (maxDim >= 1100) {
                    return 70
                }
                if (maxDim >= 800) {
                    return 50
                }
                if (maxDim >= 500) {
                    return 40
                }
                return 30
            }

            ws.on('message', async(data, isBinary) => {
                if (!authed || isBinary) {
                    return
                }
                const message = String(data)
                try {
                    if (await webRtcTransport.handleMessage(id, ws, message)) {
                        return
                    }
                }
                catch (error) {
                    log.warn('WebRTC signaling failed for iOS device %s: %s', options.serial, error.message)
                    if (ws.readyState === ws.OPEN) {
                        ws.send(JSON.stringify({
                            type: 'webrtc_error',
                            message: 'Unable to start WebRTC stream'
                        }))
                    }
                    return
                }
                const match = /^(on|off|(size) ([0-9]+)x([0-9]+))$/.exec(message)
                if (!match) {
                    return
                }
                if (match[2] === 'size') {
                    if (scalingDebounceTimer) {
                        clearTimeout(scalingDebounceTimer)
                    }
                    const width = Number(match[3])
                    const height = Number(match[4])
                    scalingDebounceTimer = setTimeout(() => {
                        scalingDebounceTimer = null
                        WdaClient.setViewportScaling(pickScalingForViewport(width, height))
                    }, 300)
                    return
                }
                if (match[1] === 'off') {
                    jpegViewers.delete(id)
                    streamPaused = true
                    stopMjpegStream()
                    log.info('Screen stream paused by client (tab hidden)')
                }
                else if (match[1] === 'on') {
                    jpegViewers.set(id, network)
                    streamPaused = false
                    startMjpegStream().catch(err => handleSocketError(err, 'Consumer error'))
                    log.info('Screen stream resumed by client')
                }
            })

            const stream = new Writable({
                write(chunk, encoding, callback) {
                    if (streamPaused) {
                        callback()
                        return
                    }

                    const now = Date.now()
                    network.queued = Math.max(network.queued, ws.bufferedAmount)
                    if ((now - lastFrameSentAt) < Math.floor(1000 / Math.min(targetFps, network.profile.fps))) {
                        callback()
                        return
                    }

                    if (ws.readyState === ws.OPEN && ws.bufferedAmount < maxBufferedBytes) {
                        lastFrameSentAt = now
                        ws.send(chunk)
                    }
                    callback()
                }
            })

            stream.socket = ws

            let isConnectionAlive = true

            function handleSocketError(err, message) {
                log.error('%s: %s', message, err)
                notifier.setDeviceTemporaryUnavailable(err)
                ws.close()
            }

            const stopMjpegStream = () => {
                mjpegStartGeneration += 1
                mjpegStarting = false
                const activeFrameStream = frameStream
                frameStream = null
                activeFrameStream?.unpipe?.()
                // Only abort() closes a postman-request connection; WDA keeps
                // taking screenshots for as long as it stays open.
                activeFrameStream?.abort?.()
                const pendingStream = pendingFrameStream
                pendingFrameStream = null
                pendingStream?.abort?.()
                consumer?.unpipe?.()
                consumer?.destroy?.()
                consumer = null
            }

            const openMjpegRequest = () => new Promise((resolve, reject) => {
                const candidate = request.get(url)
                pendingFrameStream = candidate
                candidate.once('response', response => {
                    if (pendingFrameStream === candidate) {
                        pendingFrameStream = null
                    }
                    resolve({candidate, response})
                })
                candidate.once('error', err => {
                    if (pendingFrameStream === candidate) {
                        pendingFrameStream = null
                    }
                    reject(err)
                })
            })

            const activateMjpegStream = (result, generation) => {
                frameStream = result.candidate
                consumer = new MjpegConsumer()
                consumer.on('error', err => {
                    if (generation === mjpegStartGeneration && !streamPaused) {
                        handleSocketError(err, 'Consumer error')
                    }
                })
                result.candidate.on('error', err => {
                    if (generation === mjpegStartGeneration && !streamPaused && isConnectionAlive) {
                        handleSocketError(err, 'frameStream error')
                    }
                })
                result.response.pipe(consumer).pipe(stream, {end: false})
                WdaClient.startSession().catch((err) => {
                    log.warn('Failed to start WDA session from stream: %s', err?.message || err)
                })
                mjpegStarting = false
            }

            const startMjpegStream = async() => {
                if (streamPaused || !isConnectionAlive || frameStream || mjpegStarting) {
                    return
                }

                const generation = ++mjpegStartGeneration
                mjpegStarting = true
                let lastError = null
                for (let attempt = 0; attempt < 10; attempt += 1) {
                    if (attempt > 0) {
                        await new Promise(resolve => setTimeout(resolve, 1000))
                    }
                    if (generation !== mjpegStartGeneration || streamPaused || !isConnectionAlive) {
                        return
                    }

                    try {
                        const result = await openMjpegRequest()
                        if (generation !== mjpegStartGeneration || streamPaused || !isConnectionAlive) {
                            result.candidate.abort()
                            return
                        }
                        if (result.response.statusCode < 200 || result.response.statusCode >= 300) {
                            result.candidate.abort()
                            throw new Error(`WDA MJPEG request failed with HTTP ${result.response.statusCode}`)
                        }

                        activateMjpegStream(result, generation)
                        return
                    }
                    catch (err) {
                        lastError = err
                    }
                }

                mjpegStarting = false
                if (generation === mjpegStartGeneration && !streamPaused && isConnectionAlive) {
                    handleSocketError(lastError || new Error('Connection failed to WDA MJPEG port'), 'Consumer error')
                }
            }

            stream.on('error', (err) => {
                log.warn('Stream error: %s', err?.message || err)
                stopMjpegStream()
            })
            stream.socket.on('error', (err) => {
                log.warn('Websocket stream error: %s', err?.message || err)
                stopMjpegStream()
            })
            ws.once('close', async() => {
                jpegViewers.delete(id)
                isConnectionAlive = false
                const canStopSession = removeViewer()
                clearInterval(orientationPollTimer)
                if (scalingDebounceTimer) {
                    clearTimeout(scalingDebounceTimer)
                }
                stopMjpegStream()
                webRtcTransport.removeWebSocketClient(id)
                await webRtcTransport.removePeer(id).catch(error => {
                    log.warn('Failed to close iOS WebRTC peer: %s', error.message)
                })
                if (!canStopSession()) {
                    return
                }

                WdaClient.viewportScaling = null
                if (WdaClient.deviceType !== 'Apple TV' && WdaClient.orientation !== 'PORTRAIT') {
                    WdaClient.rotation({orientation: 'PORTRAIT'}).catch(error => {
                        log.warn('Failed to turn the screen upright: %s', error.message)
                    })
                    await new Promise(resolve => setTimeout(resolve, 2000))
                }
                if (canStopSession()) {
                    await WdaClient.stopSession().catch(error => {
                        log.warn('Failed to stop iOS screen session: %s', error.message)
                    })
                }
            })
        })
    })
