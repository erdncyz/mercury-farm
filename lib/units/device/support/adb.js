import syrup from '@devicefarmer/stf-syrup'
import {createClient} from '@u4/adbkit'
import './adb-socket-guard.js'
import {freePortAtEnd} from '../../../util/adb-connection.js'
import {openFirst} from '../../../util/connection.js'
import logger from '../../../util/logger.js'
import * as promiseutil from '../../../util/promiseutil.js'
export default syrup.serial()
    .define(

        /**
         * @returns {import("@u4/adbkit").Client}
         */
        function adbmodule(options) {
            var log = logger.createLogger('device:support:adb')

            const adb = createClient({
                host: options.adbHost,
                port: options.adbPort,
                // The provider found the device on this ADB server. When the server is local, adbkit
                // would open USB devices itself instead, and that way it knows no network devices.
                backend: 'native'
            })
            const connect = adb.connection.bind(adb)
            adb.connection = async() => {
                const connection = await openFirst(connect, late => late.end())
                freePortAtEnd(connection.socket)
                return connection
            }

            function ensureBootComplete() {
                return promiseutil.periodicNotify(adb.getDevice(options.serial).waitBootComplete(), 1000)
                    .progressed(function() {
                        log.info('Waiting for boot to complete')
                    })
                    .timeout(options.bootCompleteTimeout)
            }

            return ensureBootComplete()
                .return(adb)
        })
