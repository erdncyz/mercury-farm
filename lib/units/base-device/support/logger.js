import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import {DeviceLogMessage} from '../../../wire/wire.js'
import wireutil from '../../../wire/util.js'
import push from '../../base-device/support/push.js'
export default syrup.serial()
    .dependency(push)
    .define((options, push) => {
        // Show serial number in logs
        logger.setGlobalIdentifier(options.serial)

        if (!options.disableLogsOverWire) {
            // Forward all logs
            logger.on('entry', entry => {
                push.send([
                    wireutil.global,
                    wireutil.pack(DeviceLogMessage, {
                        serial: options.serial,
                        timestamp: entry.timestamp / 1000,
                        priority: entry.priority,
                        tag: entry.tag,
                        pid: entry.pid,
                        message: entry.message,
                        identifier: entry.identifier,
                        origin: entry.origin,
                        details: entry.details?.slice(0, 4000)
                    })
                ])
            })
        }
        else {
            const l = logger.createLogger('device:logger')
            l.warn('Pushing logs over wire is disabled')
        }
        return logger
    })
