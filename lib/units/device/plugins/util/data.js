import syrup from '@devicefarmer/stf-syrup'
import * as deviceData from '@devicefarmer/stf-device-db'
import logger from '../../../../util/logger.js'
import identity from './identity.js'
export default syrup.serial()
    .dependency(identity)
    .define(function(options, identity) {
        const log = logger.createLogger('device:plugins:data')
        function find() {
            let data = deviceData.find(identity)
            if (!data) {
                // Most devices are newer than this database, and nothing depends on it.
                log.info('No entry in the device database for %s', identity.model)
            }
            return data
        }
        return find()
    })
