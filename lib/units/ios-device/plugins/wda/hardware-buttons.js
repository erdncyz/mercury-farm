import {setTimeout as delay} from 'node:timers/promises'

// backboardd routes events from a new CoreDevice HID session only after it
// has matched the session's virtual services, so a fresh session loses its
// first press. One session is opened ahead of time and kept for later presses.
export const HARDWARE_BUTTON_WARMUP_MS = 2000
// Volume up let go, without having been pressed: changes nothing on the device.
const NO_PRESS = /** @type {const} */ ({usagePage: 0x0c, usageCode: 0xe9, state: 'up'})

/** Opens a session. The library connects with the first message, so one goes out at once. */
export async function connectHardwareButtons(serial, load = () => import('appium-ios-remotexpc')) {
    const {Services} = await load()
    const service = await Services.startHidIndigoService(serial)
    await service.sendButton(NO_PRESS)
    return service
}

/**
 * Hardware button presses over the CoreDevice HID (Indigo) service. Unlike
 * WDA's `/wda/homescreen`, a real Home press also leaves the app switcher,
 * App Library, Today View and other SpringBoard screens.
 *
 * @param {string} serial
 * @param {{load?: () => Promise<any>, warmupMs?: number}} [opts]
 */
export function createHardwareButtons(serial, {load, warmupMs = HARDWARE_BUTTON_WARMUP_MS} = {}) {
    let pending = null

    const drop = session => {
        if (pending === session) {
            pending = null
        }
        session.then(service => service.close?.()).catch(() => {})
    }

    const open = () => {
        if (!pending) {
            const session = connectHardwareButtons(serial, load).then(service => delay(warmupMs, service))
            session.catch(() => drop(session))
            pending = session
        }
        return pending
    }

    return {
        warm() {
            open().catch(() => {})
        },
        async press(name) {
            const session = open()
            try {
                await (await session).pressButton(name)
            }
            catch (error) {
                drop(session)
                throw error
            }
        },
        close() {
            if (pending) {
                drop(pending)
            }
        }
    }
}

/** Real devices on iOS 17+ expose the HID service through their RemoteXPC tunnel. */
export function supportsHardwareButtons({isSimulator, osVersion}) {
    const major = Number.parseInt(String(osVersion ?? ''), 10)
    return !isSimulator && major >= 17
}
