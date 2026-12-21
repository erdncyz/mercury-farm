import {execFile} from 'node:child_process'
import {panelPoint} from './fast-input.js'

const keys = {enter: 40, escape: 41, del: 42, tab: 43, space: 44, dpad_right: 79,
    dpad_left: 80, dpad_down: 81, dpad_up: 82, forward_del: 76}
const apps = {settings: 'com.apple.Preferences', store: 'com.apple.AppStore',
    search: 'com.apple.mobilesafari', finder: 'com.apple.findmy', camera: 'com.apple.camera'}
const buttons = {home: [1, 'home'], volume_up: [6, 'volume-up'], volume_down: [7, 'volume-down']}

function run(args, input) {
    return new Promise((resolve, reject) => {
        const proc = execFile('xcrun', args, {timeout: 12000}, (error, stdout) => error ? reject(error) : resolve(stdout))
        proc.stdin?.on('error', reject)
        proc.stdin?.end(input)
    })
}

export class ManualControl {
    constructor(options, group) {
        this.options = options
        this.group = group
        this.device = options.nativeDevice
        this.sim = options.isSimulator
        this.serial = options.serial
        this.tail = Promise.resolve()
        this.epoch = 0
    }

    async allowed() {
        await this.group.get()
        if (this.group.isAutomation() || this.options.automating) {
            throw new Error('Automation owns input')
        }
    }

    enqueue(action) {
        const epoch = this.epoch
        const result = this.tail.then(async() => {
            await this.allowed()
            if (epoch !== this.epoch) {
                throw new Error('Expired manual input')
            }
            return action()
        })
        this.tail = result.catch(() => {})
        return result
    }

    warm() {
        if (this.sim || this.options.automating || this.group.isAutomation()) {
            return Promise.resolve()
        }
        return this.enqueue(() => this.device.command('ping'))
    }

    release() {
        this.epoch++
        this.pending = null
        this.tail = this.tail.then(async() => {
            try {
                await this.lift()
            }
            finally {
                if (!this.sim) {
                    this.device.close()
                }
            }
        }).catch(error => console.warn('iOS input release failed:', error.message))
        return this.tail
    }

    async lift() {
        const old = this.finger
        this.finger = null
        if (old) {
            await this.device.touch('up', old.point)
        }
    }

    sample(phase, message) {
        // A first gesture can arrive during helper startup. Preserve its initial
        // path, then coalesce outstanding motion without crossing a down/up.
        if (phase === 'down') {
            this.initialMoves = 5
        }
        if (phase === 'move' && this.pending && this.pending.contact === message.contact) {
            this.pending.message = message
            return Promise.resolve()
        }
        const item = {contact: message.contact, message}
        this.pending = phase === 'move' && !this.initialMoves ? item : null
        if (phase === 'move' && this.initialMoves) {
            this.initialMoves--
        }
        return this.enqueue(async() => {
            if (this.pending === item) {
                this.pending = null
            }
            const {x, y, contact} = item.message
            if (this.finger && this.finger.contact !== contact) {
                return
            }
            if (phase === 'up') {
                return this.lift()
            }
            if (phase === 'move' && !this.finger) {
                return
            }
            if (![x, y].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
                throw new Error('Invalid touch position')
            }
            if (phase === 'down') {
                await this.lift()
            }
            const display = this.options.display || await this.options.refreshDisplay?.()
            if (!display) {
                throw new Error('No active iOS display')
            }
            const point = this.sim ? {
                x: x * (display.width - 1) / display.scale,
                y: y * (display.height - 1) / display.scale
            } : panelPoint({x, y}, display.rotation)
            this.finger = {point, contact}
            await this.device.touch(phase, point)
        })
    }

    async press(key) {
        await this.lift()
        if (Object.hasOwn(apps, key)) {
            return run(this.sim ? ['simctl', 'launch', this.serial, apps[key]] :
                ['devicectl', 'device', 'process', 'launch', '--device', this.serial, apps[key]])
        }
        if (key === 'app_switch') {
            if (!this.sim) {
                return this.device.button('appSwitcher', this.options.display?.rotation)
            }
            return this.device.hid(...[0, 1, 0, 1].map(direction => ({press: {direction, action: {button: {button: 1}}}})))
        }
        if (key === 'power') {
            if (!this.sim) {
                return this.device.button('lock')
            }
            return this.pair({button: {button: 2}})
        }
        if (!this.sim && key === 'mute') {
            return this.device.button('mute')
        }
        if (Object.hasOwn(buttons, key)) {
            const [button, name] = buttons[key]
            return this.sim ? this.pair({button: {button}}) : this.device.button(name, this.options.display?.rotation)
        }
        if (Object.hasOwn(keys, key)) {
            return this.sim ? this.pair({key: {keycode: keys[key]}}) : this.device.command('key ' + keys[key])
        }
        if (key?.length === 1) {
            return this.type(key)
        }
        throw new Error('Unsupported iOS button')
    }

    // Wakes the screen and opens a lock screen that needs no passcode.
    async unlock() {
        await this.lift()
        if (this.sim) {
            return this.pair({button: {button: 1}})
        }
        return this.device.button('unlock')
    }

    pair(action) {
        return this.device.hid({press: {direction: 0, action}}, {press: {direction: 1, action}})
    }

    async type(text) {
        if (!text) {
            return
        }
        if (this.sim) {
            return this.device.hid({text: {text}})
        }
        if (/^[ -~]{1,512}$/.test(text)) {
            return this.device.command('text ' + text)
        }
        // Unicode text needs the device pasteboard and Command+V.
        await this.clipboard(text)
        try {
            await this.device.command('keys 227 25')
        }
        finally {
            await this.device.command('keys')
        }
    }

    clipboard(value) {
        const copy = value !== undefined
        return run(this.sim ? ['simctl', copy ? 'pbcopy' : 'pbpaste', this.serial] :
            ['devicectl', 'device', 'pasteboard', copy ? 'copy' : 'paste', '--device', this.serial, '--quiet'], value)
    }

    openUrl(url) {
        const target = new URL(url)
        if (!['http:', 'https:'].includes(target.protocol)) {
            throw new Error('Unsupported URL')
        }
        return run(this.sim ? ['simctl', 'openurl', this.serial, target.href] :
            ['devicectl', 'device', 'process', 'launch', '--device', this.serial, '--payload-url', target.href, apps.search])
    }

    async rotate(rotation) {
        const index = [0, 90, 180, 270].indexOf(rotation)
        if (index < 0) {
            throw new Error('Invalid rotation')
        }
        await this.lift()
        if (this.sim) {
            await this.device.request('setOrientation', {orientation: [0, 2, 1, 3][index], confirm: true})
        }
        else {
            await run(['devicectl', 'device', 'orientation', 'set', '--device', this.serial,
                ['portrait', 'landscapeLeft', 'portraitUpsideDown', 'landscapeRight'][index]])
        }
        await this.options.refreshDisplay()
    }
}
