import syrup from '@devicefarmer/stf-syrup'
import lifecycle from '../../util/lifecycle.js'
import logger from '../../util/logger.js'
import group from '../base-device/plugins/group.js'
import heartbeat from '../base-device/plugins/heartbeat.js'
import solo from '../base-device/plugins/solo.js'
import deviceLogger from '../base-device/support/logger.js'
import apps from './plugins/apps.js'
import device from './plugins/device.js'
import identity from './plugins/identity.js'
import logs from './plugins/logs.js'
import remote from './plugins/remote.js'
import screen from './plugins/screen.js'
import session from './plugins/session.js'
import tv from './plugins/tv.js'

/** One LG or Roku TV. The provider has paired it and introduced it to the farm. */
export default options => syrup.serial()
    .dependency(deviceLogger)
    .dependency(tv)
    .define(async(options, deviceLogger, tv) => {
        const log = logger.createLogger('tv-device')
        // A provider that was killed cannot end its workers, and the next one starts its own.
        process.once('disconnect', () => {
            if (!lifecycle.ending) {
                lifecycle.graceful(new Error('The provider is gone'))
            }
        })
        try {
            log.info('Connecting to the TV at %s', options.host)
            await tv.start()
            await syrup.serial()
                .dependency(heartbeat)
                .dependency(solo)
                .dependency(group)
                .dependency(session)
                .dependency(identity)
                .dependency(screen)
                .dependency(remote)
                .dependency(apps)
                .dependency(logs)
                .dependency(device)
                .define((options, heartbeat, solo, group) => {
                    solo.poke(group)
                    process.send?.('ready')
                    log.info('Started')
                })
                .consume(options)
        }
        catch (/** @type {any} */ error) {
            lifecycle.fatal(error.message)
        }
    })
    .consume(options)
