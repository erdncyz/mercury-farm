// USB screen mirroring briefly re-enumerates a physical device. Keep its worker
// and listening relays alive long enough for the same UDID to reconnect.
export function createUsbDetachGuard(onDetach, graceMs = 3000, timers = globalThis) {
    const pending = new Map()

    const attached = (udid) => {
        if (!pending.has(udid)) {
            return false
        }
        const timer = pending.get(udid)
        timers.clearTimeout(timer)
        pending.delete(udid)
        return true
    }

    return {
        attached,
        detached(udid) {
            if (pending.has(udid)) {
                return
            }
            const timer = timers.setTimeout(() => {
                pending.delete(udid)
                onDetach(udid)
            }, graceMs)
            pending.set(udid, timer)
        },
        stop() {
            for (const timer of pending.values()) {
                timers.clearTimeout(timer)
            }
            pending.clear()
        }
    }
}
