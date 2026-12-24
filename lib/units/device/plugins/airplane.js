import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import {AirplaneSetMessage} from '../../../wire/wire.js'
import push from '../../base-device/support/push.js'
import router from '../../base-device/support/router.js'
import adb from '../support/adb.js'

/** @param device the adb client of the device */
export const setAirplaneMode = async(device, enabled) => {
    await device.execOut(`cmd connectivity airplane-mode ${enabled ? 'enable' : 'disable'}`)

    // Android 10 and older do not know the command and do not report that as an error.
    const setting = await device.execOut('settings get global airplane_mode_on', 'utf8')
    if ((setting.trim() === '1') !== enabled) {
        throw new Error(`Airplane mode stayed ${enabled ? 'off' : 'on'}`)
    }
}

export default syrup.serial()
    .dependency(adb)
    .dependency(router)
    .dependency(push)
    .define((options, adb, router, push) => {
        const log = logger.createLogger('device:plugins:airplane')

        router.on(AirplaneSetMessage, async(channel, {enabled}) => {
            const reply = wireutil.reply(options.serial)
            log.info('Turning airplane mode %s', enabled ? 'on' : 'off')
            try {
                await setAirplaneMode(adb.getDevice(options.serial), enabled)
                push.send([channel, reply.okay()])
            }
            catch (/** @type {any} */ err) {
                log.error('Airplane mode could not be changed: %s', err.message)
                push.send([channel, reply.fail(err.message)])
            }
        })
    })
