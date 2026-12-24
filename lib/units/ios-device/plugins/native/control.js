import {execFile} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import {panelPoint} from './fast-input.js'
import {canType, keystrokes} from './keyboard-layout.js'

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
// Two presses closer together than this open the app switcher.
const SINGLE_PRESS_MS = 600
const PASTE = {usage: 25, modifiers: [227]}
// What idb answers for a text its keys cannot type. It has pressed none of them by then.
const NOT_TYPED = 3
const UNLOCK = 2
// A key takes about thirty milliseconds, and nothing else reaches the phone meanwhile.
const MAX_TYPED = 200

export function run(args, input) {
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
        this.device.readLayout()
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

    // "Repair touch" on the page. A connection can go bad without reporting it: the phone then
    // ignores touches that all look fine here. So it is replaced without asking.
    async repair() {
        await this.allowed()
        if (this.sim) {
            return
        }
        await this.release({close: true})
        await this.warm()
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
                this.inSwitcher = false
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
        const {inSwitcher} = this
        this.inSwitcher = key === 'app_switch'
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
                await this.pair({button: {button}})
                // In the app switcher a press leads back to the app, and only the next one home.
                if (name === 'home' && inSwitcher) {
                    await delay(SINGLE_PRESS_MS)
                    await this.pair({button: {button}})
                }
                return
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

    // A key of the browser's keyboard. It repeats while held, and so does the press.
    keyDown(key) {
        return this.press(key)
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
            // The Home button only wakes a sleeping screen. A runtime idb cannot unlock gets at least that.
            return this.device.request('lockScreen', {action: UNLOCK}).catch(() => this.pair({button: {button: 1}}))
        }
        return this.device.button('unlock')
    }

    // The button that wakes a phone is Home: one that is awake would leave its app.
    async wake() {
        const {asleep} = await this.options.refreshDisplay()
        if (asleep) {
            await this.unlock()
        }
    }

    pair(action) {
        return this.device.hid({press: {direction: 0, action}}, {press: {direction: 1, action}})
    }

    // No key carries an emoji, and Return would send a message instead of starting a new line.
    // Such text goes through the pasteboard, and on a phone so does a long one; iOS may ask
    // whether to allow the paste.
    async type(text) {
        if (!text) {
            return
        }
        if (this.sim) {
            return this.typeOnSimulator(text)
        }
        const epoch = this.epoch
        const wanted = () => epoch === this.epoch
        const layout = await this.device.layout()
        // Without the phone's own layout only the characters of a US keyboard are tried.
        const hasKeys = layout ? canType(text, layout) && !/\p{Cc}/u.test(text) : /^[ -~]+$/.test(text)
        if (hasKeys && text.length <= MAX_TYPED) {
            return this.device.type(keystrokes(text, layout || 'us'), wanted)
        }
        await this.clipboard(text)
        return this.device.type([PASTE], wanted)
    }

    // idb presses the keys of the layout the simulator uses, and as fast as it can.
    async typeOnSimulator(text) {
        if (!/\p{Cc}/u.test(text)) {
            try {
                return await this.device.hid({text: {text}})
            }
            catch (/** @type {any} */ error) {
                if (error.code !== NOT_TYPED) {
                    throw error
                }
            }
        }
        await this.clipboard(text)
        const key = (keycode, direction) => ({press: {direction, action: {key: {keycode}}}})
        const [command] = PASTE.modifiers
        return this.device.hid(key(command, 0), key(PASTE.usage, 0), key(PASTE.usage, 1), key(command, 1))
    }

    clipboard(value) {
        const copy = value !== undefined
        const done = run(['devicectl', 'device', 'pasteboard', copy ? 'copy' : 'paste', '--device', this.serial, '--quiet'], value)
        // An Xcode before 27 reaches a simulator with simctl only. The one of Xcode 27 is no
        // substitute: it reports success and leaves the pasteboard of iOS 18 as it was.
        return this.sim ? done.catch(() => run(['simctl', copy ? 'pbcopy' : 'pbpaste', this.serial], value)) : done
    }

    // Where no app claims the link devicectl gives up only after ten seconds. Input does not wait
    // for that: the outcome comes in an object, so that the queue does not wait for it either.
    openUrl(url) {
        const {href, protocol} = new URL(url)
        const opened = run(this.linkCommand(href, protocol))
        opened.catch(() => {})
        return {opened}
    }

    // Web pages open in Safari, any other link in the app that claims it.
    linkCommand(href, protocol) {
        if (this.sim) {
            return ['simctl', 'openurl', this.serial, href]
        }
        return ['http:', 'https:'].includes(protocol) ?
            ['devicectl', 'device', 'process', 'launch', '--device', this.serial, '--payload-url', href, apps.search] :
            ['devicectl', 'device', 'process', 'openURL', '--device', this.serial, href]
    }

    async rotate(rotation) {
        const index = [0, 90, 180, 270].indexOf(rotation)
        if (index < 0) {
            throw new Error('Invalid rotation')
        }
        await this.lift()
        if (this.sim) {
            await this.device.rotate(rotation)
        }
        else {
            await run(['devicectl', 'device', 'orientation', 'set', '--device', this.serial,
                ['portrait', 'landscapeLeft', 'portraitUpsideDown', 'landscapeRight'][index]])
        }
        await this.options.refreshDisplay()
    }
}
