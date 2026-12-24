import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wire from '../../../wire/index.js'
import wireutil from '../../../wire/util.js'
import service from './service.js'
import {withTimeout} from '../../../util/promiseutil.js'
import router from '../../base-device/support/router.js'
import push from '../../base-device/support/push.js'
import {SdStatusMessage} from '../../../wire/wire.js'
export default syrup.serial()
    .dependency(service)
    .dependency(router)
    .dependency(push)
    .define(function(options, service, router, push) {
        var log = logger.createLogger('device:plugins:sd')
        router.on(SdStatusMessage, function(channel, message) {
            var reply = wireutil.reply(options.serial)
            log.info('Getting SD card status')
            withTimeout(service.getSdStatus(message), 30000)
                .then(function(mounted) {
                    push.send([
                        channel,
                        reply.okay(mounted ? 'sd_mounted' : 'sd_unmounted')
                    ])
                })
                .catch(function(err) {
                    log.error('Getting SD card status failed: %s', err)
                    push.send([
                        channel,
                        reply.fail(err.message)
                    ])
                })
        })
    })
