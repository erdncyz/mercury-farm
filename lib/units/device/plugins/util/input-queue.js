import {setTimeout as delay} from 'node:timers/promises'

// Android reports text as delivered a moment before the field has it. Without a pause a
// Backspace overtook it every time on Android TV 16; 50 ms were enough there.
const SETTLE_MS = 100

/**
 * Passes typed text and keys on in the order they came. Text takes a shell command, and several
 * of those at once finish in any order. One runs at a time; letters typed meanwhile go together.
 *
 * @param {(text: string) => Promise<unknown>} sendText
 */
export function createInputQueue(sendText) {

    /** @type {Promise<unknown>} */
    let queue = Promise.resolve()

    /** @type {{text: string, sent: Promise<unknown>} | null} */
    let waiting = null
    let settledAt = 0

    /** @param {() => unknown} action */
    const add = action => {
        const done = queue.then(action)
        queue = done.catch(() => {})
        return done
    }

    return {

        /** @param {string} text */
        type(text) {
            if (!waiting) {
                const next = {text: '', sent: queue}
                next.sent = add(async() => {
                    if (waiting === next) {
                        waiting = null
                    }
                    await sendText(next.text)
                    settledAt = performance.now() + SETTLE_MS
                })
                waiting = next
            }
            waiting.text += text
            return waiting.sent
        },

        /** @param {() => unknown} send */
        key(send) {
            // Text typed after this key must not join the text before it.
            waiting = null
            return add(async() => {
                const pause = settledAt - performance.now()
                if (pause > 0) {
                    await delay(pause)
                }
                return send()
            })
        }
    }
}
