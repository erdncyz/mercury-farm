import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import router from '../../base-device/support/router.js'
import push from '../../base-device/support/push.js'
import {DevicePoseMessage} from '../../../wire/wire.js'
import {POSE_ANGLES} from './util/simulator.js'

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
                await options.nativeDevice.request('setHingeAngle', {angle: POSE_ANGLES[message.pose], confirm: true})
                await options.refreshDisplay()
            })
                .then(() => push.send([channel, reply.okay()]))
                .catch((error) => {
                    log.error('Could not set pose "%s": %s', message.pose, error.message)
                    push.send([channel, reply.fail(error.message)])
                })
        })
    })
