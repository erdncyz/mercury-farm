import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import * as grouputil from '../../../util/grouputil.js'
import solo from './solo.js'
import identity from './util/identity.js'
import service from './service.js'
import router from '../../base-device/support/router.js'
import push from '../../base-device/support/push.js'
import sub from '../../base-device/support/sub.js'
import channels from '../../base-device/support/channels.js'
import group from '../../base-device/plugins/group.js'

export default syrup.serial()
    .dependency(solo)
    .dependency(identity)
    .dependency(service)
    .dependency(router)
    .dependency(push)
    .dependency(sub)
    .dependency(channels)
    .dependency(group)
    .define(async(options, solo, ident, /** @type {any} */ service, router, push, sub, channels, group) => {
        const log = logger.createLogger('device:plugins:group')

        group.setCheckBeforeAction(async(message: any) =>
            !message.requirements || grouputil.match(ident, message.requirements)
        )

        // A device without this is still of use to its user.
        const setWakeLock = (change: Promise<void>) =>
            change.catch((err: any) => log.warn('Could not change whether the screen stays on: %s', err?.message || err))

        group.on('join', () => {
            service.freezeRotation(0)
            service.sendCommand('input keyevent 224') // KEYCODE_WAKEUP
                .catch((err: any) => log.warn('Could not turn the screen on: %s', err?.message || err))
            service.selectKeyboard() // The user before may have chosen another one.
            setWakeLock(service.acquireWakeLock())
        })

        group.on('leave', async() => {
            try {
                if (options.screenReset) {
                    service.pressKey('home')
                    service.thawRotation()
                }
            }
            catch (err: any) {
                log.error('Resetting the screen on group.leave failed: %s', err?.message)
            }
            finally {
                setWakeLock(service.releaseWakeLock())
            }
        })

        return group
    })
