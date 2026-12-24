import {isTvOs} from '../util/apple-tv.js'

// Physical devices below iOS 27 and tvOS 27 have no CoreDevice screen stream, so
// manual control keeps the WDA screen and input used before Mercury 0.20.
export const NATIVE_MANUAL_MIN_IOS = 27

const majorVersion = deviceInfo => Number.parseInt(/(\d+)/.exec(deviceInfo?.os_version || '')?.[1] || '', 10)

/** Whether the device is known to have no screen stream of its own. "0.0" stands for a version nobody could read. */
export function lacksNativeStream(deviceInfo) {
    const major = majorVersion(deviceInfo)
    return major > 0 && major < NATIVE_MANUAL_MIN_IOS
}

export function usesWdaManualControl({isSimulator, deviceInfo}) {
    // idb controls iOS simulators only, and a tvOS simulator offers no screen stream either.
    if (isSimulator) {
        return isTvOs(deviceInfo)
    }
    return !(majorVersion(deviceInfo) >= NATIVE_MANUAL_MIN_IOS)
}

const MIN_SWIPE_DELTA = 0.004
const MIN_FLICK_DELTA = 0.012
const FLICK_MAX_ELAPSED_MS = 220
const SWIPE_DURATION = 0.12

// The browser streams every finger move. WDA replays a gesture as one action,
// so keep the primary finger's path and send a tap or swipe when it lifts.
export function createGestureTracker(now = Date.now) {
    let gesture = null
    return {
        down({x, y, contact}) {
            if (contact) {
                return false
            }
            gesture = {from: {x, y}, to: {x, y}, startedAt: now(), swiped: false}
            return true
        },
        move({x, y, contact}) {
            if (!contact && gesture) {
                gesture.to = {x, y}
            }
        },
        // An older client already sent the swipe itself.
        swiped() {
            if (gesture) {
                gesture.swiped = true
            }
        },

        /** @returns {false | null | {fromX: number, fromY: number, toX: number, toY: number, duration: number}} */
        up({contact}) {
            if (contact) {
                return false
            }
            const current = gesture
            gesture = null
            if (!current || current.swiped) {
                return null
            }
            const dx = Math.abs(current.to.x - current.from.x)
            const dy = Math.abs(current.to.y - current.from.y)
            if (dx < MIN_SWIPE_DELTA && dy < MIN_SWIPE_DELTA) {
                return null
            }
            const distance = Math.hypot(dx, dy)
            const flick = now() - current.startedAt <= FLICK_MAX_ELAPSED_MS && distance >= MIN_FLICK_DELTA
            const duration = flick ? Math.max(0.1, 0.2 - Math.min(1, distance / 0.35) * 0.1) : SWIPE_DURATION
            return {fromX: current.from.x, fromY: current.from.y, toX: current.to.x, toY: current.to.y, duration}
        }
    }
}
