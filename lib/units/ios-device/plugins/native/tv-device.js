import {setTimeout as delay} from 'node:timers/promises'
import logger from '../../../../util/logger.js'
import {TV_SCREEN, mountDeveloperImage, withDeveloperImage} from '../util/apple-tv.js'
import {noTunnelError} from '../util/ios-tunnel-control.js'
import {captureScreenshot} from './fast-input.js'
import {LAYOUT_NAMES, layoutOf, readKeyboard} from './keyboard-layout.js'

const log = logger.createLogger('ios-device:tv')

const KEYBOARD_PAGE = 7
const SHIFT_AND_OPTION = [0xE1, 0xE2]
const STATES = {down: 1n, up: 2n}
// A new input session needs a moment before the device takes anything from it.
const WARMUP_MS = 2000
// tvOS kept up without any pause; this leaves room for a busy one.
const KEY_GAP_MS = 8
const STUCK_MS = 1000

function inputEvent(input, state) {
    const [usagePage, usageCode] = input
    return usagePage === KEYBOARD_PAGE ? {
        messageType: 'IndigoKeyboardButtonEvent',
        featureIdentifier: 'com.apple.coredevice.feature.remote.hid.keyboard',
        payload: {state: STATES[state], usageCode: BigInt(usageCode)}
    } : {
        messageType: 'IndigoButtonEvent',
        featureIdentifier: 'com.apple.coredevice.feature.remote.hid.button',
        payload: {state: STATES[state], usagePage: BigInt(usagePage), usageCode: BigInt(usageCode)}
    }
}

// A device grants the library a number of bytes at a time. What goes beyond waits in the
// library without an error, and would wait forever if the device granted no more.
async function delivered(transport) {
    for (let waited = 0; transport?.sendQueue?.length; waited += 50) {
        if (waited >= STUCK_MS) {
            return false
        }
        await delay(50)
    }
    return true
}

/**
 * An Apple TV with tvOS 27 or later. The input service that takes the touches of an
 * iPhone takes the buttons of the remote and the keys of a keyboard here.
 */
export class TvDevice {

    /**
     * @param {string} serial
     * @param {{
     *   load?: () => Promise<any>, mount?: (udid: string) => Promise<void>,
     *   keyboard?: string, warmupMs?: number, keyGapMs?: number
     * }} [deps] keyboard is us, tr or empty for the keyboard language of the TV
     */
    constructor(serial, {
        load = () => import('appium-ios-remotexpc'),
        mount = mountDeveloperImage,
        keyboard = process.env.IOS_APPLE_TV_KEYBOARD,
        warmupMs = WARMUP_MS,
        keyGapMs = KEY_GAP_MS
    } = {}) {
        this.serial = serial
        this.load = load
        this.mount = mount
        this.keyboard = String(keyboard || '').trim().toLowerCase()
        this.warmupMs = warmupMs
        this.keyGapMs = keyGapMs

        /** @type {Promise<any> | null} */
        this.session = null
        this.typesWith = Promise.resolve('us')
    }

    async display() {
        return {...TV_SCREEN}
    }

    screenshot() {
        return captureScreenshot(this.serial)
    }

    /** Loads what the screen and the input need ahead of the first viewer. */
    prepare() {
        return this.mount(this.serial)
    }

    // One session serves every key: a new one loses its first press. That is also why a
    // broken one is replaced here, before the library connects again without a word.
    async open() {
        const current = await this.session?.catch(() => null)
        if (current?.transport && !current.transport.isConnected) {
            this.close()
        }
        if (!this.session) {
            const session = this.connect()
            this.session = session
            session.catch(() => {
                if (this.session === session) {
                    this.session = null
                }
            })
        }
        return this.session
    }

    async connect() {
        const {Services} = await this.load()
        let service
        try {
            service = await withDeveloperImage(this.serial, () => Services.startHidIndigoService(this.serial), this.mount)
        }
        catch (/** @type {any} */ err) {
            throw err?.code === 'ERR_TUNNEL_AVAILABILITY' ? noTunnelError(err, true) : err
        }
        // The library connects with the first message. This one changes nothing, or releases
        // what a session that broke down while typing left behind.
        for (const usage of SHIFT_AND_OPTION) {
            await service.send(inputEvent([KEYBOARD_PAGE, usage], 'up'))
        }
        this.typesWith = this.readLayout()
        await delay(this.warmupMs)
        return service
    }

    // Read again for every session: someone may have changed the language on the TV.
    async readLayout() {
        if (LAYOUT_NAMES.includes(this.keyboard)) {
            return this.keyboard
        }
        let language = ''
        try {
            const {createLockdownServiceForTunnel} = await this.load()
            language = await readKeyboard(await createLockdownServiceForTunnel(this.serial))
        }
        catch (/** @type {any} */ err) {
            log.warn('Could not read the keyboard language of the Apple TV: %s', err?.message || err)
        }
        const layout = layoutOf(language)
        if (!layout) {
            log.warn('Typing on the Apple TV with the US key layout; its keyboard language is %s (see IOS_APPLE_TV_KEYBOARD)',
                language || 'unknown')
        }
        return layout || 'us'
    }

    async send(message) {
        const service = await this.open()
        try {
            await service.send(message)
        }
        catch (error) {
            this.close()
            throw error
        }
        if (!await delivered(service.transport)) {
            // It never left this Mac whole, so sending it again presses nothing twice.
            this.close()
            await (await this.open()).send(message)
        }
    }

    /**
     * Presses or releases a button of the remote, or a key of the keyboard.
     *
     * @param {number[]} input HID usage page and usage; page 7 is the keyboard
     * @param {'down' | 'up'} state
     */
    press(input, state) {
        return this.send(inputEvent(input, state))
    }

    /** The name of the layout to pass to keystrokes(). */
    async layout() {
        await this.open()
        return this.typesWith
    }

    /**
     * @param {{usage: number, modifiers: number[]}[]} strokes
     * @param {() => boolean} [wanted] typing stops once this is false
     */
    async type(strokes, wanted = () => true) {
        const key = async(usage, state) => {
            await this.press([KEYBOARD_PAGE, usage], state)
            await delay(this.keyGapMs)
        }
        let held = []
        const hold = async modifiers => {
            const before = held
            held = modifiers
            for (const usage of before.filter(usage => !modifiers.includes(usage))) {
                await key(usage, 'up')
            }
            for (const usage of modifiers.filter(usage => !before.includes(usage))) {
                await key(usage, 'down')
            }
        }
        for (const {usage, modifiers} of strokes) {
            if (!wanted()) {
                break
            }
            await hold(modifiers)
            await key(usage, 'down')
            await key(usage, 'up')
        }
        await hold([])
    }

    close() {
        const {session} = this
        this.session = null
        session?.then(service => service.close()).catch(() => {})
    }
}
