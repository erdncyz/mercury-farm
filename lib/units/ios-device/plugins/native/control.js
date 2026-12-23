import {execFile} from 'node:child_process'
import {panelPoint} from './fast-input.js'

const keys = {enter: 40, escape: 41, del: 42, tab: 43, space: 44, dpad_right: 79,
    dpad_left: 80, dpad_down: 81, dpad_up: 82, forward_del: 76,
    move_home: 74, page_up: 75, move_end: 77, page_down: 78,
    f1: 58, f2: 59, f3: 60, f4: 61, f5: 62, f6: 63, f7: 64, f8: 65, f9: 66, f10: 67, f11: 68, f12: 69}
// Browser keys with nothing to do on iOS. Caps Lock must stay here: text arrives
// already in the right case, and the device's own Caps Lock would change it.
const ignored = new Set(['caps_lock', 'num_lock', 'insert', 'menu'])
const apps = {settings: 'com.apple.Preferences', store: 'com.apple.AppStore',
    search: 'com.apple.mobilesafari', finder: 'com.apple.findmy', camera: 'com.apple.camera'}
const buttons = {home: [1, 'home'], volume_up: [6, 'volume-up'], volume_down: [7, 'volume-down']}
// A new helper needs about five seconds before its input reaches the screen,
// so it is opened ahead of the first session and kept open between sessions.
// This is how often one that died while nobody was looking is replaced.
const STANDBY_CHECK_MS = 30 * 1000
const HOME_CHECK_MS = 700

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
        // The helper answers a ping at once but sets up its HID services on the
        // first HID command: that takes about four seconds and the gesture that
        // paid for it never reaches the screen. Releasing all keys pays instead.
        const prime = async() => {
            await this.device.command('ping')
            await this.device.command('keys')
            this.primed = this.device.opens
        }
        // A helper that died while idle is found here; the retry opens a new one.
        return this.enqueue(() => prime().catch(prime))
    }

    // Keeps a primed helper ready while no one is on the device. Outside a
    // session it only pings; all keys are released once per new helper.
    standby() {
        if (this.sim || this.keeper) {
            return
        }
        const check = () => {
            this.tail = this.tail.then(async() => {
                if (this.options.automating || this.group.isAutomation()) {
                    return
                }
                await this.device.command('ping')
                if (this.primed !== this.device.opens) {
                    await this.device.command('keys')
                    this.primed = this.device.opens
                }
            }).catch(() => {})
        }
        check()
        this.keeper = setInterval(check, STANDBY_CHECK_MS)
        this.keeper.unref?.()
    }

    // Ends a session: queued input expires and the finger lifts. The helper
    // stays open for the next session unless `close` is set, as it is when
    // automation takes the device.
    release({close = false} = {}) {
        this.epoch++
        this.pending = null
        const shut = () => {
            if (!this.sim) {
                this.device.close()
            }
        }
        this.tail = this.tail.then(async() => {
            try {
                await this.lift()
            }
            catch (error) {
                shut()
                throw error
            }
            if (close) {
                shut()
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
        if (ignored.has(key)) {
            return
        }
        await this.lift()
        if (Object.hasOwn(apps, key)) {
            return run(this.sim ? ['simctl', 'launch', this.serial, apps[key]] :
                ['devicectl', 'device', 'process', 'launch', '--device', this.serial, apps[key]])
        }
        if (key === 'app_switch') {
            if (!this.sim) {
                return this.device.button('appSwitcher', await this.rotation())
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
            if (this.sim) {
                return this.pair({button: {button}})
            }
            const rotation = await this.rotation()
            await this.device.button(name, rotation)
            if (name === 'home' && !rotation) {
                this.confirmHome()
            }
            return
        }
        if (Object.hasOwn(keys, key)) {
            return this.sim ? this.pair({key: {keycode: keys[key]}}) : this.device.command('key ' + keys[key])
        }
        if (key?.length === 1) {
            return this.type(key)
        }
        throw new Error(`Unsupported iOS button: ${key}`)
    }

    // Home and the app switcher are a swipe from whichever edge is now the
    // bottom. The rotation on record is up to a second old, and an app that
    // has just opened in landscape would get the swipe on the wrong edge.
    async rotation() {
        const display = await this.options.refreshDisplay?.().catch(() => null)
        return (display || this.options.display)?.rotation
    }

    // An app still turning to landscape reads as portrait, and the Home swipe
    // then runs along what has become its side. A screen found turned shortly
    // after is that app, still open: the hardware press takes it home.
    confirmHome() {
        clearTimeout(this.homeCheck)
        this.homeCheck = setTimeout(() => {
            this.enqueue(async() => {
                const rotation = await this.rotation()
                if (rotation) {
                    await this.device.button('home', rotation)
                }
            }).catch(() => {})
        }, HOME_CHECK_MS)
        this.homeCheck.unref?.()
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
