import NativeCapture from './native-h264-capture.js'

let capture
let pending = 0
let needsKeyframe = false
let config = null

// A slow receiver must not create an unbounded video queue. Resume at an
// independently decodable frame, with the latest SPS/PPS.
function send(message) {
    if (!process.connected || !process.send) {
        return
    }
    pending += 1
    process.send(message, error => {
        if (error) {
            capture?.stop()
        }
        pending -= 1
    })
}

function failed(error) {
    send({type: 'error', message: error.message, code: error.code})
}

process.once('disconnect', () => {
    capture?.stop()
    setTimeout(() => process.exit(0), 1000).unref()
})

process.once('message', async options => {
    if (!options || typeof options !== 'object') {
        failed(new Error('Missing native screen options'))
        return
    }
    capture = new NativeCapture(options)
    capture.on('warning', error => send({type: 'warning', message: error.message}))
    capture.on('error', failed)
    capture.on('packet', packet => {
        if (packet.config) {
            config = packet
        }
        if (pending >= 4) {
            needsKeyframe = true
            return
        }
        if (needsKeyframe) {
            if (!packet.keyframe) {
                return
            }
            if (config) {
                send({type: 'packet', packet: config})
            }
            needsKeyframe = false
        }
        send({type: 'packet', packet})
    })
    try {
        send({type: 'ready', info: await capture.start()})
    }
    catch (error) {
        failed(error)
    }
})
