/**
 * The picture of a sleeping device is black, so it is woken for whoever takes it.
 *
 * @template T
 * @param {{waking?: Promise<any> | null}} options of the device
 * @param {() => Promise<T>} wake
 * @returns {Promise<T>}
 */
export const wakeTaken = (options, wake) => {
    const waking = options.waking = wake().finally(() => {
        if (options.waking === waking) {
            options.waking = null
        }
    })
    return waking
}

/**
 * iOS turns its screen off after a while, and the page has a black picture from then on. It hears of that,
 * but not of the lock of a device that is just being woken.
 *
 * @param {{send: (message: string) => void}} ws
 * @param {{waking?: Promise<any> | null}} options of the device
 * @returns {(locked: boolean) => void} To be called with every look at the device
 */
export const createLockTeller = (ws, options) => {
    let told = false
    return locked => {
        if (locked === told || locked && options.waking) {
            return
        }
        told = locked
        ws.send(JSON.stringify({type: 'locked', locked}))
    }
}
