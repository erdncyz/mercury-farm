import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import router from '../../base-device/support/router.js'
import push from '../../base-device/support/push.js'
import {DevicePoseMessage} from '../../../wire/wire.js'
import {POSE_ANGLES, setPose} from './util/simulator.js'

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
                try {
                    // Folding waits for SpringBoard to move the scenes between screens.
                    await options.nativeDevice.request('setHingeAngle', {angle: POSE_ANGLES[message.pose], confirm: true}, 30000)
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
