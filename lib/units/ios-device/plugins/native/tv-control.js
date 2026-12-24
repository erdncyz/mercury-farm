import {setTimeout as delay} from 'node:timers/promises'
import logger from '../../../../util/logger.js'
import {TV_SCREEN} from '../util/apple-tv.js'
import {TV_APPS, tvKeyAt} from '../wda/tv-remote.js'
import {ManualControl, run} from './control.js'
import {keystrokes} from './keyboard-layout.js'

const log = logger.createLogger('ios-device:tv')

// HID usages as [page, usage]: page 1 and 12 are buttons of the remote, page 7 is a keyboard.
// Enter is the Return key and not OK, for the reason given in tv-remote.js. Volume and power
// are missing: a real remote sends those to the television.
const KEYS = {
    dpad_up: [1, 0x8C],
    dpad_down: [1, 0x8D],
    dpad_left: [1, 0x8B],
    dpad_right: [1, 0x8A],
    dpad_center: [1, 0x89],
    back: [1, 0x86],
    escape: [1, 0x86],
    menu: [1, 0x86],
    home: [12, 0x40],
    media_play_pause: [12, 0xCD],
    page_up: [12, 0x9C],
    page_down: [12, 0x9D],
    enter: [7, 40],
    del: [7, 42],
    tab: [7, 43],
    forward_del: [7, 76],
    move_home: [7, 74],
    move_end: [7, 77]
}
const WAKE = [1, 0x83]
const PRESS_MS = 50
// A browser that loses the keyboard focus never reports the release of a key.
const MAX_HOLD_MS = 10000

/** Manual control of an Apple TV with tvOS 27 or later: its remote and a keyboard. */
export class TvControl extends ManualControl {
    constructor(options, group) {
        super(options, group)

        /** @type {Map<string, {input: number[], timer: NodeJS.Timeout}>} what is down, by who holds it */
        this.held = new Map()
    }

    // Connects while the picture is still loading, so the first key does not wait for it.
    warm() {
        if (this.options.automating || this.group.isAutomation()) {
            return Promise.resolve()
        }
        return this.enqueue(() => this.device.open())
    }

    // Nothing has to stay open between two sessions, but loading the developer image takes a while.
    standby() {
        this.device.prepare().catch(error => log.warn(error.message))
    }

    async down(holder, input) {
        const before = this.held.get(holder)
        clearTimeout(before?.timer)
        const timer = setTimeout(() => this.enqueue(() => this.up(holder)).catch(() => {}), MAX_HOLD_MS)
        timer.unref()
        this.held.set(holder, {input, timer})
        // The TV itself repeats what is held, so a repeat of the browser changes nothing.
        if (!before) {
            await this.device.press(input, 'down')
        }
    }

    async up(holder) {
        const held = this.held.get(holder)
        if (held) {
            clearTimeout(held.timer)
            this.held.delete(holder)
            await this.device.press(held.input, 'up')
        }
    }

    async lift() {
        const held = [...this.held.values()]
        // Forgotten first: one that fails to go up must not count as held in the next session.
        this.held.clear()
        held.forEach(({timer}) => clearTimeout(timer))
        for (const {input} of held) {
            await this.device.press(input, 'up')
        }
    }

    async tap(input) {
        await this.device.press(input, 'down')
        await delay(PRESS_MS)
        await this.device.press(input, 'up')
    }

    async press(key) {
        if (Object.hasOwn(TV_APPS, key)) {
            await this.lift()
            return run(['devicectl', 'device', 'process', 'launch', '--device', this.serial, TV_APPS[key]])
        }
        if (Object.hasOwn(KEYS, key)) {
            return this.tap(KEYS[key])
        }
        if (key?.length === 1) {
            return this.type(key)
        }
        throw new Error(`Apple TV has no "${key}" button`)
    }

    /** A key of the browser's keyboard stays down until keyUp(). Those the TV lacks do nothing. */
    async keyDown(key) {
        if (Object.hasOwn(KEYS, key)) {
            await this.down(key, KEYS[key])
        }
    }

    keyUp(key) {
        return this.up(key)
    }

    // The remote has no pointer: a click presses the button for that side of the picture.
    sample(phase, {contact, x, y}) {
        if (contact || phase === 'move') {
            return Promise.resolve()
        }
        return this.enqueue(async() => {
            await this.up('pointer')
            if (phase === 'up') {
                return
            }
            if (![x, y].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
                throw new Error('Invalid touch position')
            }
            await this.down('pointer', KEYS[tvKeyAt(x * TV_SCREEN.width, y * TV_SCREEN.height)])
        })
    }

    async type(text) {
        if (!text) {
            return
        }
        const epoch = this.epoch
        const strokes = keystrokes(text, await this.device.layout())
        await this.device.type(strokes, () => epoch === this.epoch)
    }

    async clipboard(value) {
        if (typeof value !== 'string') {
            throw new Error('Apple TV has no clipboard')
        }
        return this.type(value)
    }

    // A TV has no browser: every link opens the app that claims it.
    linkCommand(href) {
        return ['devicectl', 'device', 'process', 'openURL', '--device', this.serial, href]
    }

    unlock() {
        return this.tap(WAKE)
    }

    async rotate() {}
}
