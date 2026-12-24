import {setTimeout as delay} from 'node:timers/promises'

/**
 * Passes keys and typed text on to the TV one after the other, in the order they came. Two that
 * are on their way at once can arrive the other way round.
 */
export class TvInput {

    /** @type {Promise<unknown>} */
    #queue = Promise.resolve()
    #waiting = 0
    #held = new Set()

    /** @type {{text: string, sent: Promise<unknown>} | null} typed, but not on its way yet */
    #next = null
    #typed = false

    /**
     * @param {{
     *   key: (key: string, context: {typed: boolean}) => Promise<any> | false,
     *   text: (text: string) => Promise<any>,
     *   keyPauseMs: number
     * }} tv
     */
    constructor(tv) {
        this.tv = tv
    }

    #add(action) {
        this.#waiting += 1
        const done = this.#queue.then(action).finally(() => {
            this.#waiting -= 1
        })
        this.#queue = done.catch(() => {})
        return done
    }

    /**
     * @param {string} key
     * @returns {Promise<unknown>} fails when the TV has no such button
     */
    press(key) {
        // Text typed after this key must not join the text before it.
        this.#next = null
        return this.#add(async() => {
            const sent = this.tv.key(key, {typed: this.#typed})
            if (sent === false) {
                throw new Error(`This TV has no "${key}" button`)
            }
            if (key !== 'del') {
                this.#typed = false
            }
            await sent
            await delay(this.tv.keyPauseMs)
        })
    }

    /** A key of the browser's keyboard went down, or repeats because it is held. */
    keyDown(key) {
        const repeated = this.#held.has(key)
        this.#held.add(key)
        // The keyboard repeats faster than the TV follows. Presses that pile up would keep moving
        // the focus after the key is released.
        return repeated && this.#waiting ? Promise.resolve() : this.press(key)
    }

    keyUp(key) {
        this.#held.delete(key)
    }

    /** Letters typed while the TV is busy go together. */
    type(text) {
        if (!this.#next) {
            const next = {text: '', sent: /** @type {Promise<unknown>} */ (Promise.resolve())}
            next.sent = this.#add(async() => {
                if (this.#next === next) {
                    this.#next = null
                }
                await this.tv.text(next.text)
                this.#typed = true
            })
            this.#next = next
        }
        this.#next.text += text
        return this.#next.sent
    }
}
