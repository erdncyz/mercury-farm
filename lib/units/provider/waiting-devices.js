import wireutil from '../../wire/util.js'
import {DeviceHeartbeatMessage} from '../../wire/wire.js'

/**
 * A device stays on the list as long as somebody tells the farm every few seconds that it is still there.
 * Its worker does so. This does it for the devices that have none, for instance while a phone asks its user
 * whether this computer may debug it.
 *
 * @param {{idsWithoutWorker: string[]}} processManager
 * @param {{send: (frames: any[]) => any}} push
 * @param {number} interval in milliseconds
 * @returns {() => void} ends it
 */
export const speakForWaitingDevices = (processManager, push, interval) => {
    const timer = setInterval(() => {
        for (const serial of processManager.idsWithoutWorker) {
            push.send([wireutil.global, wireutil.pack(DeviceHeartbeatMessage, {serial})])
        }
    }, interval)
    return () => clearInterval(timer)
}
