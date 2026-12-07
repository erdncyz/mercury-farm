import {Transform} from 'node:stream'

// WebDriverAgent logs through xcodebuild for as long as it runs, and a call
// that keeps failing can log the same line many times a second (the iPhone Duo
// simulator wrote ~350 MB a day of one CVPixelBufferCreate error). A line seen
// again within the window is counted instead of written; the count is written
// when the line next appears after the window.
const TIMESTAMP = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?[+-]\d{4} /
const THREAD = /\[\d+:\d+\]/

const messageOf = line => line.replace(TIMESTAMP, '').replace(THREAD, '')

export function createRepeatFilter({windowMs = 60000, maxMessages = 1000, now = Date.now} = {}) {
    const seen = new Map()
    let partial = ''

    const filterLine = (line, push) => {
        const message = messageOf(line)
        const time = now()
        const entry = seen.get(message)
        if (entry && time < entry.until) {
            entry.repeats += 1
            return
        }
        if (entry?.repeats) {
            push(`(the next message repeated ${entry.repeats} times in the last ${Math.round(windowMs / 1000)} s)\n`)
        }
        seen.delete(message)
        seen.set(message, {until: time + windowMs, repeats: 0})
        if (seen.size > maxMessages) {
            seen.delete(seen.keys().next().value)
        }
        push(line + '\n')
    }

    return new Transform({
        transform(chunk, encoding, callback) {
            const lines = (partial + chunk.toString()).split('\n')
            partial = lines.pop()
            for (const line of lines) {
                filterLine(line, text => this.push(text))
            }
            callback()
        },
        flush(callback) {
            if (partial) {
                filterLine(partial, text => this.push(text))
            }
            callback()
        }
    })
}
