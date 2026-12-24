import {MediaStream, MediaStreamTrack, RTCPeerConnection, RtpHeader, RtpPacket, useH264} from 'werift'
import {AUTO_QUALITY, encoderOptions, fastest, monitorScreen} from './adaptive.js'
import logger from '../../../../util/logger.js'

const MAX_SDP_LENGTH = 256 * 1024
const MAX_RTP_PAYLOAD_SIZE = 1200
const MAX_CACHED_GOP_SIZE = 8 * 1024 * 1024
const MAX_WEBSOCKET_BUFFERED_BYTES = 512 * 1024
const ICE_PORT_ROTATION_STEP = 16
const CAPTURE_IDLE_TIMEOUT_MS = 3000
const KEYFRAME_REFRESH_INTERVAL_MS = 2000
const ACTIVE_STREAM_MS = 1500

export function splitAnnexB(data) {
    const starts = []
    for (let index = 0; index + 3 < data.length;) {
        if (data[index] === 0 && data[index + 1] === 0 && data[index + 2] === 1) {
            starts.push({offset: index, length: 3})
            index += 3
        }
        else if (data[index] === 0 && data[index + 1] === 0 &&
            data[index + 2] === 0 && data[index + 3] === 1) {
            starts.push({offset: index, length: 4})
            index += 4
        }
        else {
            index += 1
        }
    }
    if (!starts.length) {
        return data.length ? [data] : []
    }
    return starts.map((start, index) => {
        const from = start.offset + start.length
        let to = starts[index + 1]?.offset ?? data.length
        while (to > from && data[to - 1] === 0) {
            to -= 1
        }
        return data.subarray(from, to)
    }).filter(nal => nal.length > 0)
}

export class H264RtpPacketizer {
    constructor(payloadType = 102) {
        this.payloadType = payloadType
        this.sequenceNumber = Math.floor(Math.random() * 0x10000)
        this.ssrc = Math.floor(Math.random() * 0x100000000) >>> 0
    }

    packetize(data, timestamp) {
        const nalUnits = splitAnnexB(data)
        const packets = []
        nalUnits.forEach((nal, nalIndex) => {
            const lastNal = nalIndex === nalUnits.length - 1
            if (nal.length <= MAX_RTP_PAYLOAD_SIZE) {
                packets.push(this.makePacket(nal, timestamp, lastNal))
                return
            }

            const nalHeader = nal[0]
            const fuIndicator = (nalHeader & 0xe0) | 28
            const nalType = nalHeader & 0x1f
            const fragmentSize = MAX_RTP_PAYLOAD_SIZE - 2
            const payload = nal.subarray(1)
            for (let offset = 0; offset < payload.length; offset += fragmentSize) {
                const end = Math.min(payload.length, offset + fragmentSize)
                const fuHeader = (offset === 0 ? 0x80 : 0) |
                    (end === payload.length ? 0x40 : 0) | nalType
                packets.push(this.makePacket(
                    Buffer.concat([Buffer.from([fuIndicator, fuHeader]), payload.subarray(offset, end)]),
                    timestamp,
                    lastNal && end === payload.length
                ))
            }
        })
        return packets
    }

    makePacket(payload, timestamp, marker) {
        const packet = new RtpPacket(new RtpHeader({
            payloadType: this.payloadType,
            sequenceNumber: this.sequenceNumber,
            timestamp,
            ssrc: this.ssrc,
            marker
        }), payload)
        this.sequenceNumber = (this.sequenceNumber + 1) & 0xffff
        return packet
    }
}

function parseIceServers(value) {
    if (!value) {
        return []
    }
    try {
        const servers = typeof value === 'string' ? JSON.parse(value) : value
        if (!Array.isArray(servers) || servers.some(server =>
            !server || (typeof server.urls !== 'string' && !Array.isArray(server.urls)))) {
            throw new Error('expected an array of RTCIceServer objects')
        }
        return servers
    }
    catch (error) {
        throw new Error(`Invalid SCREEN_WEBRTC_ICE_SERVERS: ${error.message}`)
    }
}

function toRtpTimestamp(pts) {
    const microseconds = Number.isFinite(pts) && pts > 0 ? pts : Date.now() * 1000
    return Math.floor(microseconds * 90 / 1000) >>> 0
}

export default class AndroidWebRtcTransport {
    constructor(options, scrcpy, transportOptions = {}) {
        this.options = options
        this.scrcpy = scrcpy
        this.platform = transportOptions.platform || 'Android'
        this.streamIdPrefix = transportOptions.streamIdPrefix || this.platform.toLowerCase()
        this.captureOptions = transportOptions.captureOptions || {}
        this.failureReason = transportOptions.failureReason || (() => 'capture_failed')
        this.lastFailure = ''
        this.log = logger.createLogger(`${this.streamIdPrefix}-device:plugins:screen:webrtc`)
        this.quality = new WeakMap()
        this.encoderLevel = fastest
        this.wantedQuality = AUTO_QUALITY
        this.encoderQuality = AUTO_QUALITY
        this.lastFrameAt = 0
        this.nextAdjustment = 0
        this.pendingSwitch = null
        this.peers = new Map()
        this.webSocketClients = new Map()
        this.webSocketNeedsKeyframe = new WeakMap()
        this.webSocketStats = new WeakMap()
        this.pendingIceCandidates = new Map()
        this.capture = null
        this.captureStart = null
        this.captureStopTimer = null
        this.lastConfig = null
        this.gopPackets = []
        this.gopBytes = 0
        this.info = null
        this.stopping = false
        this.portRotation = Math.floor(Math.random() * 64)
        this.iceServers = this.enabled ? parseIceServers(this.options.screenWebrtcIceServers) : []
    }

    // Docker/NAT UDP proxies (notably Docker Desktop on macOS) keep stale flow
    // entries for a UDP port that was just closed and rebound, silently
    // dropping the browser's STUN checks on the next session. Rotating the
    // ICE port window makes consecutive sessions bind ports that were not
    // recently released, so negotiation does not hit a dead flow. Keep the
    // windows disjoint: returning [start, max] would still let werift reuse a
    // port from every earlier (overlapping) window.
    allocateIcePortRange() {
        const min = Number(this.options.screenWebrtcPortMin) || 13000
        const max = Number(this.options.screenWebrtcPortMax) || 13100
        const portCount = max - min + 1
        if (portCount <= ICE_PORT_ROTATION_STEP) {
            return [min, max]
        }

        const windows = Math.ceil(portCount / ICE_PORT_ROTATION_STEP)
        const start = min + (this.portRotation % windows) * ICE_PORT_ROTATION_STEP
        const end = Math.min(max, start + ICE_PORT_ROTATION_STEP - 1)
        this.portRotation += 1
        return [start, end]
    }

    get enabled() {
        return Boolean(this.options.screenWebrtc)
    }

    get clientConfig() {
        return {
            iceServers: this.iceServers,
            timeoutMs: Number(this.options.screenWebrtcTimeout) || 8000
        }
    }

    async handleMessage(id, ws, message) {
        if ((this.enabled || this.captureOptions.nativeOnly) && message === 'h264_on') {
            await this.addWebSocketClient(id, ws)
            return true
        }
        if ((this.enabled || this.captureOptions.nativeOnly) && message === 'h264_off') {
            this.removeWebSocketClient(id)
            return true
        }
        if (!this.enabled || typeof message !== 'string' || message[0] !== '{') {
            return false
        }

        let signal
        try {
            signal = JSON.parse(message)
        }
        catch {
            return false
        }

        if (signal.type === 'webrtc_offer') {
            await this.createPeer(id, ws, signal)
            return true
        }
        if (signal.type === 'webrtc_ice') {
            const peer = this.peers.get(id)
            if (peer) {
                const candidate = signal.candidate || null
                if (!peer.remoteDescriptionSet) {
                    if (peer.pendingIceCandidates.length < 64) {
                        peer.pendingIceCandidates.push(candidate)
                    }
                }
                else {
                    await this.addIceCandidate(peer, candidate)
                }
            }
            else {
                const candidates = this.pendingIceCandidates.get(id) || []
                if (candidates.length < 64) {
                    candidates.push(signal.candidate || null)
                    this.pendingIceCandidates.set(id, candidates)
                }
            }
            return true
        }
        if (signal.type === 'webrtc_stop') {
            this.pendingIceCandidates.delete(id)
            await this.removePeer(id)
            return true
        }
        return false
    }

    async addWebSocketClient(id, ws) {
        this.cancelScheduledCaptureStop()
        this.webSocketClients.set(id, ws)
        this.webSocketStats.set(ws, {since: Date.now(), sent: 0, keyframes: 0, bytes: 0, dropped: 0, waited: 0})
        this.webSocketNeedsKeyframe.set(ws, true)
        const start = this.ensureCapture()
        const {capture} = this
        let info
        try {
            info = await start
        }
        catch (error) {
            // Forget the failed start, or it answers the next attempt too, although its cause may be gone.
            if (this.capture === capture) {
                this.onCaptureError(error)
            }
            return
        }
        if (this.webSocketClients.get(id) !== ws) {
            return
        }
        this.sendJson(ws, {type: 'codec', codec: 'h264', width: info.width, height: info.height})
        if (this.lastConfig) {
            this.sendWebSocketPacket(ws, this.lastConfig)
        }
        for (const packet of this.gopPackets) {
            this.sendWebSocketPacket(ws, packet)
        }
    }

    removeWebSocketClient(id) {
        const ws = this.webSocketClients.get(id)
        const stats = ws && this.webSocketStats.get(ws)
        if (stats) {
            // A viewer whose screen "froze" shows here as few keyframes with many dropped or waiting frames.
            this.log.info('H.264 viewer left after %ds: %d frames (%d keyframes, %d KB) sent, %d dropped on a full socket, %d held until a keyframe',
                Math.round((Date.now() - stats.since) / 1000), stats.sent, stats.keyframes, Math.round(stats.bytes / 1024),
                stats.dropped, stats.waited)
            this.webSocketStats.delete(ws)
        }
        this.webSocketClients.delete(id)
        if (this.peers.size === 0 && this.webSocketClients.size === 0) {
            this.scheduleCaptureStop()
        }
    }

    cancelScheduledCaptureStop() {
        if (this.captureStopTimer) {
            clearTimeout(this.captureStopTimer)
            this.captureStopTimer = null
        }
    }

    scheduleCaptureStop() {
        this.cancelScheduledCaptureStop()
        this.captureStopTimer = setTimeout(() => {
            this.captureStopTimer = null
            if (this.peers.size === 0 && this.webSocketClients.size === 0) {
                this.stopCapture()
            }
        }, CAPTURE_IDLE_TIMEOUT_MS)
        this.captureStopTimer.unref?.()
    }

    pauseCapture() {
        this.capture?.pause?.()
    }

    resumeCapture() {
        this.capture?.resume?.()
    }

    async createPeer(id, ws, signal) {
        if (!signal.sdp || signal.sdp.type !== 'offer' ||
            typeof signal.sdp.sdp !== 'string' || signal.sdp.sdp.length > MAX_SDP_LENGTH) {
            throw new Error('Invalid WebRTC offer')
        }

        await this.removePeer(id)
        // A capture kept warm after its last viewer left holds a GOP that began
        // seconds ago. Replayed with its original RTP timestamps, the browser's
        // jitter buffer decodes the keyframe, discards the rest and then asks for
        // a keyframe nobody sends: the picture freezes while input still works.
        // Start over, as a first viewer would. WebCodecs viewers on the WebSocket
        // decode the replay as it arrives and keep the warm capture.
        this.dropIdleCapture()
        this.cancelScheduledCaptureStop()

        let additionalHostAddresses = []
        if (this.options.screenWebrtcPublicIp) {
            try {
                // Ensure we only pass valid IP addresses to werift, as browsers reject hostnames in ICE candidates.
                const {promises: dns} = await import('dns')
                const hosts = this.options.screenWebrtcPublicIp.split(',').map(h => h.trim()).filter(Boolean)
                for (const host of hosts) {
                    const {address} = await dns.lookup(host, {family: 4})
                    additionalHostAddresses.push(address)
                }
            }
            catch (error) {
                this.log.warn('Could not resolve screenWebrtcPublicIp "%s": %s', this.options.screenWebrtcPublicIp, error.message)
            }
        }

        const codec = useH264({payloadType: 102})
        const pc = new RTCPeerConnection({
            codecs: {video: [codec]},
            iceServers: this.iceServers,
            // Without this the library asks a server of Google when none is configured. A farm that has
            // no way out waits five seconds for it, and the page has given up on WebRTC by then.
            iceUseDefaultStunServer: false,
            // The page gets every address as it is found, so the answer waits for none.
            iceGatheringCompletion: 'standard',
            icePortRange: this.allocateIcePortRange(),
            ...(additionalHostAddresses.length > 0 ?
                {iceAdditionalHostAddresses: additionalHostAddresses} :
                {})
        })
        const track = new MediaStreamTrack({kind: 'video', codec})
        const mediaStream = new MediaStream({id: `${this.streamIdPrefix}-${this.options.serial}`})
        mediaStream.addTrack(track)
        const sender = pc.addTrack(track, mediaStream)
        sender.onRtcp.subscribe(packet => {
            const quality = this.quality.get(ws)
            if (!quality || packet.type !== 201) {
                return
            }
            for (const report of packet.reports) {
                quality.reportLoss(report.fractionLost / 256)
            }
        })

        const peer = {
            pc,
            track,
            packetizer: new H264RtpPacketizer(codec.payloadType),
            ws,
            remoteDescriptionSet: false,
            pendingIceCandidates: [],
            connected: false,
            disconnectTimer: null,
            bytes: 0,
            packets: 0,
            startedAt: Date.now()
        }
        this.peers.set(id, peer)
        const lost = () => {
            peer.lossSinceKeyframe = true
        }
        sender.onGenericNack?.subscribe(lost)
        sender.onRtcp.subscribe(packet => {
            if (packet.type === 201 && packet.reports.some(report => report.fractionLost > 0)) {
                lost()
            }
        })
        sender.onKeyFrameRequest?.subscribe(() => this.refreshKeyframe(peer))
        this.ensureCapture().catch(error => this.onCaptureError(error))

        pc.onIceCandidate.subscribe(candidate => {
            this.sendJson(ws, {
                type: 'webrtc_ice',
                candidate: candidate || null
            })
        })
        pc.connectionStateChange.subscribe(state => {
            if (state === 'connected') {
                peer.connected = true
                if (peer.disconnectTimer) {
                    clearTimeout(peer.disconnectTimer)
                    peer.disconnectTimer = null
                }
                this.sendBootstrap(peer)
            }
            if ((state === 'disconnected' || state === 'failed') && !peer.disconnectTimer) {
                peer.connected = false
                peer.disconnectTimer = setTimeout(() => {
                    this.removePeer(id).catch(error => this.log.warn('Failed to remove peer: %s', error.message))
                }, 5000)
            }
            if (state === 'closed') {
                this.removePeer(id).catch(error => this.log.warn('Failed to remove peer: %s', error.message))
            }
        })

        try {
            await pc.setRemoteDescription(signal.sdp)
            peer.remoteDescriptionSet = true
            const pendingCandidates = [
                ...(this.pendingIceCandidates.get(id) || []),
                ...peer.pendingIceCandidates
            ]
            this.pendingIceCandidates.delete(id)
            peer.pendingIceCandidates = []
            for (const candidate of pendingCandidates) {
                await this.addIceCandidate(peer, candidate)
            }
            const answer = await pc.createAnswer()
            await pc.setLocalDescription(answer)
            this.sendJson(ws, {type: 'webrtc_answer', sdp: pc.localDescription?.toJSON?.() || answer})
        }
        catch (error) {
            await this.removePeer(id)
            throw error
        }
    }

    async addIceCandidate(peer, candidate) {
        if (candidate?.candidate?.includes('.local ')) {
            this.log.debug('Ignoring browser mDNS ICE candidate for %s', this.options.serial)
            return
        }
        try {
            await peer.pc.addIceCandidate(candidate)
        }
        catch (error) {
            this.log.warn('Unable to add browser ICE candidate for %s: %s', this.options.serial, error.message)
        }
    }

    monitor(ws, onJpegSample) {
        const quality = monitorScreen(ws, sample => {
            this.adjustEncoder()
            onJpegSample(sample.profile)
        })
        this.quality.set(ws, quality)
        return quality
    }

    adjustEncoder() {
        if (this.captureOptions.nativeOnly) {
            return
        }
        if (!this.info || Date.now() < this.nextAdjustment) {
            return
        }
        // One hardware encoder per device. A slow observer must not throttle
        // the owner. JPEG pacing and socket queues remain per connection.
        let level = -1
        for (const ws of this.webSocketClients.values()) {
            level = Math.max(level, this.quality.get(ws)?.level ?? fastest)
        }
        for (const peer of this.peers.values()) {
            level = Math.max(level, this.quality.get(peer.ws)?.level ?? fastest)
        }
        // Native iOS capture can stop producing frames before its own stall
        // timeout. Warm up WDA without interrupting the native session.
        const stalled = this.capture?.source === 'native' && this.lastFrameAt &&
            Date.now() - this.lastFrameAt > 1200
        if (level < 0 || (level === this.encoderLevel && this.wantedQuality === this.encoderQuality && !stalled)) {
            return
        }
        if (this.pendingSwitch) {
            return
        }
        this.prepareSwitch(level, Boolean(stalled))
    }

    // The choice of the user under "Stream quality".
    changeQuality(quality) {
        this.wantedQuality = quality
        this.nextAdjustment = 0
        this.adjustEncoder()
    }

    // A browser that lost part of a frame stops drawing and asks for a keyframe.
    // The encoder sends one only every ten seconds, and none while the screen is
    // still, so the picture stays frozen that long while input goes on working.
    // A replacement encoder opens with a keyframe well inside a second.
    refreshKeyframe(peer) {
        const now = Date.now()
        if (this.platform === 'iOS' || this.captureOptions.nativeOnly || !this.info ||
            this.pendingSwitch || now < (this.nextKeyframeRefresh || 0)) {
            return
        }
        // A browser also asks whenever it has had no frame for three seconds,
        // which is every still screen. The request means something only while
        // frames are flowing, or when the browser has reported packets missing
        // since its last keyframe: then the still picture it shows is an old one.
        const flowing = this.lastFrameAt && now - this.lastFrameAt <= ACTIVE_STREAM_MS
        if (!flowing && !peer?.lossSinceKeyframe) {
            return
        }
        this.nextKeyframeRefresh = now + KEYFRAME_REFRESH_INTERVAL_MS
        this.log.debug('Viewer of %s asked for a keyframe; restarting the encoder', this.options.serial)
        this.prepareSwitch(this.encoderLevel)
    }

    createCapture(level, replacement = false, stalled = false) {
        // CoreDevice cannot reliably run two captures for one UDID. Use
        // the scaled WDA encoder below full quality, then restore native.
        const useWda = replacement && this.platform === 'iOS' &&
            this.captureOptions.captureMode !== 'avcapture' && (stalled || level < fastest)
        return new this.scrcpy.H264Capture(encoderOptions({
            maxSize: Number(this.options.screenWebrtcMaxSize) || 1280,
            bitrate: Number(this.options.screenWebrtcBitrate) || 1500000,
            ...this.captureOptions,
            ...(useWda && {captureMode: 'mjpeg'}),
            replacement
        }, level, this.wantedQuality))
    }

    // Never tear down a working stream until the new encoder produces both
    // parameter sets and an IDR. Metadata alone does not mean video is ready.
    prepareSwitch(level, stalled = false) {
        const candidate = this.createCapture(level, true, stalled)
        const quality = this.wantedQuality
        let config
        let metadata
        const cancel = () => {
            if (this.pendingSwitch !== cancel) {
                return
            }
            clearTimeout(timer)
            this.pendingSwitch = null
            this.nextAdjustment = Date.now() + 3000
            candidate.stop()
        }
        const giveUp = () => {
            // An encoder that cannot do what was chosen would be started again and again.
            if (this.pendingSwitch === cancel && this.wantedQuality === quality && quality !== this.encoderQuality) {
                this.log.warn('%s does not send its screen in the chosen quality, so it stays as it was', this.options.serial)
                this.wantedQuality = this.encoderQuality
            }
            cancel()
        }
        const timer = setTimeout(giveUp, 3500)
        timer.unref()
        this.pendingSwitch = cancel
        candidate.on('error', error => {
            if (this.capture === candidate) {
                this.onCaptureError(error)
            }
            else {
                giveUp()
            }
        })
        candidate.on('packet', packet => {
            if (this.capture === candidate) {
                this.onPacket(packet)
                return
            }
            if (this.pendingSwitch !== cancel) {
                return
            }
            if (packet.config) {
                config = packet
                return
            }
            if (!config || !packet.keyframe) {
                return
            }
            clearTimeout(timer)
            this.pendingSwitch = null
            const previous = this.capture
            this.capture = candidate
            this.captureStart = started
            this.info = metadata || this.info
            this.encoderLevel = level
            this.encoderQuality = quality
            this.nextAdjustment = Date.now() + 800
            for (const peer of this.peers.values()) {
                peer.needsKeyframe = true
                peer.rebase = true
            }
            this.gopPackets = []
            this.gopBytes = 0
            this.onPacket(config)
            this.onPacket(packet)
            previous?.stop()
            this.log.debug(`Switched ${this.options.serial} screen to level ${level}`)
        })
        const started = Promise.resolve().then(() => this.pendingSwitch === cancel ? candidate.start() : null)
        started.then(info => {
            metadata = info
            if (this.capture === candidate) {
                this.info = info
            }
        }).catch(error => {
            if (this.capture === candidate) {
                this.onCaptureError(error)
            }
            else {
                giveUp()
            }
        })
    }

    async ensureCapture() {
        if (this.captureStart) {
            return this.captureStart
        }

        this.stopping = false
        const capture = this.createCapture(this.encoderLevel)
        this.capture = capture
        this.encoderQuality = this.wantedQuality
        capture.on('packet', packet => {
            if (capture === this.capture) {
                this.onPacket(packet)
            }
        })
        capture.on('error', error => {
            if (capture === this.capture) {
                this.onCaptureError(error)
            }
        })
        this.capture.on?.('warning', error => {
            const log = error.expected ? this.log.info : this.log.warn
            log.call(this.log, '%s H.264 capture for %s: %s', this.platform, this.options.serial, error.message)
        })
        this.captureStart = this.capture.start().then(info => {
            if (this.capture !== capture) {
                return info
            }
            this.info = info
            this.lastFailure = ''
            this.log.info('%s H.264 capture started for %s at %dx%d%s',
                this.platform, this.options.serial, info.width, info.height,
                info.source ? ` from ${info.source}` : '')
            return info
        })
        return this.captureStart
    }

    onPacket(packet) {
        if (packet.config) {
            const changed = !this.lastConfig || !this.lastConfig.data.equals(packet.data)
            if (changed) {
                // A source/resolution change invalidates the previous source's
                // GOP. Replaying it with the new SPS/PPS corrupts new decoders.
                this.gopPackets = []
                this.gopBytes = 0
                for (const peer of this.peers.values()) {
                    peer.needsKeyframe = true
                }
            }
            this.lastConfig = packet
            for (const ws of this.webSocketClients.values()) {
                if (changed) {
                    this.webSocketNeedsKeyframe.set(ws, true)
                }
                this.sendWebSocketPacket(ws, packet)
            }
            return
        }
        this.lastFrameAt = Date.now()
        if (packet.keyframe) {
            this.gopPackets = [packet]
            this.gopBytes = packet.data.length
        }
        else if (this.gopPackets.length) {
            this.gopPackets.push(packet)
            this.gopBytes += packet.data.length
            if (this.gopBytes > MAX_CACHED_GOP_SIZE) {
                // A partial GOP cannot initialize a decoder correctly. Wait
                // for the encoder's next IDR instead of caching invalid state.
                this.gopPackets = []
                this.gopBytes = 0
            }
        }
        for (const peer of this.peers.values()) {
            if (peer.connected) {
                this.sendPacket(peer, packet)
            }
        }
        for (const ws of this.webSocketClients.values()) {
            this.sendWebSocketPacket(ws, packet)
        }
    }

    sendWebSocketPacket(ws, packet) {
        if (ws.readyState !== 1) {
            return
        }
        const quality = this.quality.get(ws)
        if (quality) {
            quality.queued = Math.max(quality.queued, ws.bufferedAmount)
        }
        const stats = this.webSocketStats.get(ws)
        if (!packet.config && ws.bufferedAmount > MAX_WEBSOCKET_BUFFERED_BYTES) {
            this.webSocketNeedsKeyframe.set(ws, true)
            if (stats) {
                stats.dropped++
            }
            return
        }
        if (this.webSocketNeedsKeyframe.get(ws) && !packet.config && !packet.keyframe) {
            if (stats) {
                stats.waited++
            }
            return
        }
        if (stats && !packet.config) {
            stats.sent++
            stats.bytes += packet.data.length
            stats.keyframes += packet.keyframe ? 1 : 0
        }
        if (packet.keyframe) {
            this.webSocketNeedsKeyframe.set(ws, false)
        }
        const header = Buffer.allocUnsafe(9)
        header.writeUInt8((packet.config ? 1 : 0) | (packet.keyframe ? 2 : 0), 0)
        header.writeBigUInt64BE(BigInt(Math.max(0, Math.floor(packet.pts || 0))), 1)
        ws.send(Buffer.concat([header, packet.data]), {binary: true}, () => {})
    }

    sendBootstrap(peer) {
        peer.needsKeyframe = true
        for (const packet of this.gopPackets) {
            this.sendPacket(peer, packet)
        }
    }

    sendPacket(peer, packet) {
        if (peer.needsKeyframe && !packet.keyframe) {
            return
        }
        try {
            const data = packet.keyframe && this.lastConfig ?
                Buffer.concat([this.lastConfig.data, packet.data]) :
                packet.data
            const sourceTime = toRtpTimestamp(packet.pts)
            if (peer.rebase && typeof peer.lastTimestamp === 'number') {
                peer.offset = peer.lastTimestamp + 3000 - sourceTime
            }
            peer.rebase = false
            const timestamp = (sourceTime + (peer.offset || 0)) >>> 0
            peer.lastTimestamp = timestamp
            const rtpPackets = peer.packetizer.packetize(data, timestamp)
            for (const rtp of rtpPackets) {
                peer.track.writeRtp(rtp)
                peer.bytes += rtp.payload.length
                peer.packets += 1
            }
            if (packet.keyframe) {
                peer.needsKeyframe = false
                peer.lossSinceKeyframe = false
            }
        }
        catch (error) {
            this.log.warn('Unable to packetize H.264 frame for %s: %s', this.options.serial, error.message)
        }
    }

    onCaptureError(error) {
        if (this.stopping) {
            return
        }
        // A viewer asks again every few seconds while the same thing is in the way: say it once.
        if (error.message !== this.lastFailure) {
            this.log.error('%s H.264 capture failed for %s: %s', this.platform, this.options.serial, error.message)
        }
        this.lastFailure = error.message
        const reason = this.failureReason(error)
        // Both transports consume the same encoder. A capture failure also
        // needs to reach viewers that already switched to WebSocket H.264.
        const viewers = new Set(this.webSocketClients.values())
        for (const peer of this.peers.values()) {
            viewers.add(peer.ws)
        }
        for (const ws of viewers) {
            this.sendJson(ws, {type: 'webrtc_error', reason, message: 'H.264 capture failed'})
        }
        this.close().catch(closeError => this.log.warn('Failed to close WebRTC transport: %s', closeError.message))
    }

    sendJson(ws, value) {
        if (ws.readyState === 1) {
            ws.send(JSON.stringify(value), () => {})
        }
    }

    async removePeer(id) {
        const peer = this.peers.get(id)
        if (!peer) {
            return
        }
        this.peers.delete(id)
        if (peer.disconnectTimer) {
            clearTimeout(peer.disconnectTimer)
        }
        peer.track.stop()
        await peer.pc.close().catch(() => {})
        const duration = Math.max(1, (Date.now() - peer.startedAt) / 1000)
        this.log.info(
            'WebRTC peer closed for %s: %d RTP packets, %d bytes, %d kbps average',
            this.options.serial,
            peer.packets,
            peer.bytes,
            Math.round(peer.bytes * 8 / duration / 1000)
        )
        if (this.peers.size === 0 && this.webSocketClients.size === 0) {
            this.scheduleCaptureStop()
        }
    }

    stopCapture() {
        this.cancelScheduledCaptureStop()
        this.stopping = true
        this.pendingSwitch?.()
        this.nextAdjustment = 0
        const previous = this.capture
        this.capture = null
        previous?.stop()
        this.encoderLevel = fastest
        this.lastFrameAt = 0
        this.captureStart = null
        this.lastConfig = null
        this.gopPackets = []
        this.gopBytes = 0
        this.info = null
    }

    // Takes effect on the next capture start. An idle capture that is only
    // waiting for its scheduled stop is dropped so it cannot mask the change.
    updateCaptureOptions(patch) {
        this.captureOptions = {...this.captureOptions, ...patch}
        this.dropIdleCapture()
    }

    dropIdleCapture() {
        if (this.capture && this.peers.size === 0 && this.webSocketClients.size === 0) {
            this.stopCapture()
        }
    }

    async close() {
        const ids = [...this.peers.keys()]
        await Promise.all(ids.map(id => this.removePeer(id)))
        this.webSocketClients.clear()
        this.stopCapture()
    }
}
