// Each socket has its own measurements. Never persist a viewer's network
// conditions in the global device settings.
export const profiles = [
    {fps: 10, bitrate: 320000, size: 480, quality: 12, scale: 25},
    {fps: 15, bitrate: 600000, size: 640, quality: 18, scale: 35},
    {fps: 25, bitrate: 1000000, size: 960, quality: 25, scale: 45},
    {fps: 30, bitrate: 1500000, size: 1280, quality: 35, scale: 55},
    {fps: 60, bitrate: Infinity, size: Infinity, quality: 45, scale: 70}
]
export const fastest = profiles.length - 1

export const AUTO_QUALITY = 15

// What the page offers under "Stream quality": a small picture arrives sooner, a
// large one shows small text. Shares of what the administrator has set, and a
// weak connection takes away from each of them.
const choices = [
    {from: 80, size: 2, bitrate: 4},
    {from: 40, size: 1.25, bitrate: 2},
    {from: AUTO_QUALITY, size: 1, bitrate: 1},
    {from: 0, size: 0.625, bitrate: 0.5}
]

function limitFor(value, thresholds) {
    const index = thresholds.findIndex(threshold => value > threshold)
    return index < 0 ? fastest : index
}

export class StreamQuality {
    level = fastest
    bad = 0
    good = 0
    ceiling = fastest
    loss = 0
    queued = 0
    lossSamples = 0

    // RTCP reports arrive less often than the half-second probes. Retain a
    // report for two probes so sustained loss can trigger a downgrade.
    reportLoss(fraction) {
        this.loss = fraction
        this.lossSamples = 2
    }

    sample(rtt) {
        const delay = limitFor(rtt, [500, 280, 160, 90])
        const loss = limitFor(this.loss, [0.12, 0.06, 0.03, 0.01])
        const backlog = limitFor(this.queued, [384 * 1024, 128 * 1024])
        this.lossSamples = Math.max(0, this.lossSamples - 1)
        if (!this.lossSamples) {
            this.loss = 0
        }
        this.queued = 0
        const target = Math.min(delay, loss, backlog)
        this.bad = target < this.level ? this.bad + 1 : 0
        // A promotion must fit the weakest sample of the last stable window.
        if (target > this.level) {
            this.good++
            this.ceiling = Math.min(this.ceiling, target)
        }
        else {
            this.good = 0
            this.ceiling = fastest
        }
        // A small RTT increase alone is often a single large video frame.
        const required = target === fastest - 1 ? 3 : 2
        if (this.bad >= required || this.good >= 6) {
            this.level = this.bad >= required ? target : Math.min(this.ceiling, this.level + 2)
            this.good = this.bad = 0
            this.ceiling = fastest
        }
        return this.level
    }

    get profile() {
        return profiles[this.level]
    }
}

export function monitorScreen(ws, onSample) {
    const quality = new StreamQuality()
    let sent = 0
    let token = ''
    const measure = (rtt) => {
        quality.queued = Math.max(quality.queued, ws.bufferedAmount)
        quality.sample(rtt)
        onSample(quality)
    }
    ws.on('pong', data => {
        if (!token || data.toString() !== token) {
            return
        }
        token = ''
        measure(performance.now() - sent)
    })
    const timer = setInterval(() => {
        if (ws.readyState !== 1) {
            return
        }
        if (token) {
            const elapsed = performance.now() - sent
            if (elapsed < 950) {
                return
            }
            measure(elapsed)
        }
        sent = performance.now()
        token = 'screen:' + sent
        ws.ping(token)
    }, 500)
    timer.unref()
    ws.once('close', () => clearInterval(timer))
    return quality
}

// JPEG pictures go to browsers without H.264, and there the choice is the quality itself.
export function jpegQuality(profile, quality) {
    if (quality === AUTO_QUALITY) {
        return profile.quality
    }
    return profile === profiles[fastest] ? quality : Math.min(quality, profile.quality)
}

export function encoderOptions(base, level, quality = AUTO_QUALITY) {
    const profile = profiles[level]
    const choice = choices.find(({from}) => quality >= from) || choices[0]
    return {
        ...base,
        maxSize: Math.min(Math.round(base.maxSize * choice.size), profile.size),
        bitrate: Math.min(Math.round(base.bitrate * choice.bitrate), profile.bitrate),
        frameRate: Math.min(base.frameRate || 60, profile.fps),
        nativeFrameRate: Math.min(base.nativeFrameRate || 60, profile.fps),
        nativeBitrate: Math.min(base.nativeBitrate || 4000000, profile.bitrate),
        avCaptureFrameRate: Math.min(base.avCaptureFrameRate || 60, profile.fps)
    }
}
