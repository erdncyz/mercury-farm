import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import {
    ConnectGetForwardUrlMessage, ConnectStartMessage, ConnectStopMessage, RebootMessage, SdStatusMessage,
    ShellCommandMessage
} from '../../../wire/wire.js'
import push from '../../base-device/support/push.js'
import router from '../../base-device/support/router.js'
import {createAnswer} from '../support/messages.js'
import tv from './tv.js'

/** Restarting the TV, and quick answers to what a TV does not have, so that nobody waits for them. */
export default syrup.serial()
    .dependency(router)
    .dependency(push)
    .dependency(tv)
    .define((options, router, push, {driver}) => {
        const log = logger.createLogger('tv-device:plugins:device')
        const answer = createAnswer({serial: options.serial, push, log})
        const refuse = reason => channel => answer(channel, 'A request', () => {
            throw new Error(reason)
        })
        const noDebugging = refuse('This TV has no debugging connection to offer')

        router
            .on(RebootMessage, channel => answer(channel, 'Restarting', () => {
                if (!('reboot' in driver)) {
                    throw new Error('LG TVs cannot be restarted over the network')
                }
                log.important('Restarting')
                return driver.reboot()
            }))
            .on(ConnectStartMessage, noDebugging)
            .on(ConnectGetForwardUrlMessage, noDebugging)
            .on(ConnectStopMessage, channel => answer(channel, 'Closing the debugging connection', () => {}))
            .on(SdStatusMessage, channel => answer(channel, 'Looking for an SD card', () => {}))
            .on(ShellCommandMessage, refuse('This TV has no shell'))
    })
