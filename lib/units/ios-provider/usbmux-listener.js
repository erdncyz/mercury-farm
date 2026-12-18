// @irdk/usbmux listens on a single socket and never reconnects. When usbmuxd
// restarts it detaches every device and closes that socket, so without a new
// listener the provider would never see a device again until it restarts.
export function watchUsbmux({usbmux, onAttach, onDetach, log, retryMs = 2000, timers = globalThis}) {
    let listener = null
    let timer = null
    let stopped = false

    const forgetDevices = () => {
        // The library only updates this map from a live listener. Drop entries a
        // dead listener can no longer remove; the next listener re-reports them.
        for (const key of Object.keys(usbmux.devices || {})) {
            delete usbmux.devices[key]
        }
    }

    const listen = () => {
        timer = null
        const current = usbmux.createListener()
        listener = current
        current.on('attached', onAttach)
        current.on('detached', onDetach)
        current.on('error', err => {
            log.warn('usbmuxd listener error: %s', err?.message || err)
        })
        current.once('close', () => {
            if (stopped || listener !== current) {
                return
            }
            listener = null
            forgetDevices()
            log.warn('usbmuxd listener closed; reconnecting in %sms', retryMs)
            timer = timers.setTimeout(listen, retryMs)
        })
    }

    listen()

    return {
        stop() {
            stopped = true
            timers.clearTimeout(timer)
            listener?.destroy()
            listener = null
        }
    }
}
