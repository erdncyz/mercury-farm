// The real screen server of one kind of device, in a process of its own like the worker of a device,
// with stand-ins for everything around it. Tells its parent the port, and when it connects to the device
// and leaves it. Any message from the parent ends the session of the user. With a fourth argument the
// device is locked.
import {EventEmitter} from 'node:events'
import {Server} from 'node:net'
import rfb from 'rfb2'

const [, , plugin, secret, lock] = process.argv
const {default: screen} = await import(`../../lib/units/${plugin}`)

const surroundings = []

// Answers whatever it is asked, which also makes everybody with a valid token the owner of the device.
const standIn = () => {
    const emitter = new EventEmitter()
    surroundings.push(emitter)
    return new Proxy(emitter, {
        get: (target, name) => {
            if (name === 'then') {
                return undefined
            }
            return name in target ? target[name] : () => standIn()
        }
    })
}
process.on('message', () => surroundings.forEach(emitter => emitter.emit('leave')))
rfb.createConnection = () => {
    process.send({device: true})
    return Object.assign(standIn(), {end: () => process.send({device: false})})
}

const {listen} = Server.prototype
Server.prototype.listen = function(...args) {
    this.once('listening', () => process.send({port: this.address().port}))
    return listen.apply(this, args)
}

const options = {
    serial: 'screen',
    secret,
    publicIp: '127.0.0.1',
    screenPort: 0,
    screenFrameRate: 24,
    screenJpegQuality: 25,
    // Other parts of the iOS worker leave these here.
    control: standIn(),
    refreshDisplay: async() => ({rotation: 0, asleep: Boolean(lock)}),
    releaseInput: () => {}
}
// The Android server takes its port and some of what surrounds it from its dependencies.
const router = {on: () => router}
const android = [
    {}, router, {}, {Scrcpy: EventEmitter},
    Object.assign(new EventEmitter(), {properties: {width: 1080, height: 2400, rotation: 0}}),
    {publicPort: 0},
    standIn()
]
const others = Array.from({length: 14}, standIn)
if (lock) {
    // WebDriverAgent is the third that the server for older phones depends on.
    Object.assign(others[2], {
        isGestureActive: () => false,
        screenRecoveryPromise: null,
        foldableRotation: async() => 0,
        isLocked: async() => true
    })
}
await screen.invoke(options, ...plugin.startsWith('device/') ? android : others)
process.on('disconnect', () => process.exit())
