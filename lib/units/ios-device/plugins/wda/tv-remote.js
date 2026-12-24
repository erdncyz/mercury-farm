// Controls an Apple TV. tvOS has no touch input: the buttons of the remote move
// the focus, and typed text goes to the focused field.

// Mercury's key names, from the control page and the browser's keyboard, and the
// buttons WebDriverAgent knows. It has none for volume and power, which a real
// remote sends to the television instead of the Apple TV.
const BUTTONS = {
    dpad_up: 'up',
    dpad_down: 'down',
    dpad_left: 'left',
    dpad_right: 'right',
    dpad_center: 'select',
    back: 'menu',
    escape: 'menu',
    menu: 'menu',
    home: 'home',
    media_play_pause: 'playPause',
    page_up: 'pageUp',
    page_down: 'pageDown'
}

// Enter is the Return key of a keyboard and not OK. While the TV shows its keyboard, OK
// types the letter that has the focus, but Return confirms the text. Elsewhere both select.
// WebDriverAgent takes a newline in typed text without doing anything.
const RETURN_KEY = {page: 7, usage: 40, duration: 0.05}

export const TV_APPS = {
    settings: 'com.apple.TVSettings',
    store: 'com.apple.TVAppStore',
    search: 'com.apple.TVSearch'
}

/**
 * The remote has no pointer, so a click on the picture presses the button for
 * that side of the screen, or selects in the middle.
 *
 * @param {number} x position in the 1920x1080 points of tvOS
 * @param {number} y
 */
export function tvKeyAt(x, y) {
    if (x < 300) {
        return 'dpad_left'
    }
    if (x > 1650) {
        return 'dpad_right'
    }
    if (y > 850) {
        return 'dpad_down'
    }
    return y < 250 ? 'dpad_up' : 'dpad_center'
}

export class TvRemote {

    /** @type {NodeJS.Timeout=} */
    typeTimer

    /**
     * @param {{
     *   send: (path: string, body: object) => Promise<any>,
     *   log: any,
     *   typeDelayMs: () => number
     * }} options `send` posts to the current WebDriverAgent session
     */
    constructor({send, log, typeDelayMs}) {
        this.send = send
        this.log = log
        this.typeDelayMs = typeDelayMs
        this.queue = Promise.resolve()
        this.waiting = 0
        this.held = new Set()
        this.text = ''
    }

    // One request at a time: two on their way at once may arrive in the wrong order.
    run(path, body) {
        this.waiting += 1
        const sent = this.queue.then(() => this.send(path, body))
        this.queue = sent.then(() => {}, () => {}).then(() => {
            this.waiting -= 1
        })
        return sent
    }

    /**
     * @param {string} key
     * @param {number} [seconds] how long the button is held down
     * @returns {Promise<any>}
     */
    press(key, seconds) {
        this.flush()
        if (Object.hasOwn(TV_APPS, key)) {
            return this.run('/wda/apps/activate', {bundleId: TV_APPS[key]})
        }
        if (key === 'enter') {
            return this.run('/wda/performIoHidEvent', RETURN_KEY)
        }
        if (!Object.hasOwn(BUTTONS, key)) {
            this.log.warn('Apple TV has no "%s" button', key)
            return Promise.resolve()
        }
        const name = BUTTONS[key]
        return this.run('/wda/pressButton', seconds ? {name, duration: seconds} : {name})
    }

    /** A key of the browser's keyboard went down, or repeats because it is held. */
    keyDown(key) {
        const repeated = this.held.has(key)
        this.held.add(key)
        // The keyboard repeats faster than the TV follows. Presses that pile up
        // would keep moving the focus after the key is released.
        if (repeated && this.waiting) {
            return
        }
        if (key === 'del') {
            this.type('\b')
        }
        else if (key === 'enter' || Object.hasOwn(BUTTONS, key)) {
            return this.press(key)
        }
    }

    keyUp(key) {
        this.held.delete(key)
    }

    /** Collects typed characters, so a word is one request. */
    type(text) {
        this.text += text
        clearTimeout(this.typeTimer)
        this.typeTimer = setTimeout(() => this.flush(), this.typeDelayMs())
    }

    /**
     * Types text whose sender waits for the result. WebDriverAgent accepts text at any time,
     * but tvOS drops it unless a text field is open, which always shows the keyboard.
     *
     * @param {string} text
     */
    async paste(text) {
        this.flush()
        const keyboards = await this.run('/elements', {using: 'class name', value: 'XCUIElementTypeKeyboard'})
        if (keyboards && !keyboards.value?.length) {
            throw new Error('No text field is open on the Apple TV; select one and press OK first')
        }
        this.type(text)
        // A refused request answers nothing.
        if (!await this.flush() && text) {
            throw new Error('The Apple TV did not take the text')
        }
    }

    /** Sends what was typed so far; resolves once the TV has it. */
    flush() {
        clearTimeout(this.typeTimer)
        const text = this.text
        this.text = ''
        return text ? this.run('/wda/keys', {value: [...text]}) : this.queue
    }
}
