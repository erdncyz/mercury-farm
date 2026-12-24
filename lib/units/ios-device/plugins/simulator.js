import {setTimeout as delay} from 'node:timers/promises'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import router from '../../base-device/support/router.js'
import push from '../../base-device/support/push.js'
import {DevicePoseMessage} from '../../../wire/wire.js'
import {POSE_ANGLES, setPose} from './util/simulator.js'

/**
 * Moves the hinge with idb and returns once it got there. idb can only wait for the
 * exact angle, which the hinge reports at its two ends. Half open, the last angle it
 * reports is some degrees short of where it stops, and idb would give up after 20 s.
 */
export const moveHinge = async(device, pose) => {
    const angle = POSE_ANGLES[pose]
    if (pose !== 'partial') {
        // Folding waits for SpringBoard to move the scenes between screens.
        await device.request('setHingeAngle', {angle, confirm: true}, 30000)
        return
    }
    await device.request('setHingeAngle', {angle}, 30000)
    let last = null
    for (let wait = 0; wait < 30; wait++) {
        await delay(100)
        // A closed one reports no angle at all: zero is left out on the way here.
        const {angle: now = 0} = await device.request('hingeAngle')
        if (now === last && Math.abs(now - angle) <= 10) {
            return
        }
        last = now
    }
    throw new Error(`The hinge stopped at ${last} degrees`)
}

// Folds and unfolds the iPhone Duo simulator. The native plugin reports
// isSimulator and foldable with the capabilities.
export default syrup.serial()
    .dependency(router)
    .dependency(push)
    .define((options, router, push) => {
        if (!options.isSimulator) {
            return
        }
        const log = logger.createLogger('ios-device:plugins:simulator')
        const reply = wireutil.reply(options.serial)

        router.on(DevicePoseMessage, (channel, message) => {
            if (!options.foldable || !Object.hasOwn(POSE_ANGLES, message.pose)) {
                push.send([channel, reply.fail('This simulator does not fold')])
                return
            }
            log.info('Setting pose "%s"', message.pose)
            options.control.enqueue(async() => {
                await options.control.lift()
                // Asleep it confirms the fold only after most of a minute.
                await options.control.wake()
                try {
                    await moveHinge(options.nativeDevice, message.pose)
                }
                catch (error) {
                    // idb needs its SimulatorFrameworkBridge for the hinge; AXe (or the
                    // built-in hinge helper) moves it without one.
                    log.warn('idb could not set pose "%s" (%s); trying AXe', message.pose, error.message)
                    await setPose(options.serial, message.pose)
                }
                await options.refreshDisplay()
            })
                .then(() => push.send([channel, reply.okay()]))
                .catch((error) => {
                    log.error('Could not set pose "%s": %s', message.pose, error.message)
                    push.send([channel, reply.fail(error.message)])
                })
        })
    })
