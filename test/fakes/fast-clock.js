/**
 * Loaded into a program under test with --import: its time passes CLOCK_SPEED times as fast, so that waits of
 * minutes take seconds. The processes that it starts inherit this.
 */
const speed = Number(process.env.CLOCK_SPEED)
const now = Date.now
const began = now()

Date.now = () => began + (now() - began) * speed
for (const name of ['setTimeout', 'setInterval']) {
    const wait = globalThis[name]
    const fast = (callback, delay = 0, ...args) => wait(callback, delay / speed, ...args)
    globalThis[name] = Object.defineProperties(fast, Object.getOwnPropertyDescriptors(wait))
}
