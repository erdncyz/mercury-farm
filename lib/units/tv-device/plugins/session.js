import {setTimeout as delay} from 'node:timers/promises'
import syrup from '@devicefarmer/stf-syrup'
import lifecycle from '../../../util/lifecycle.js'
import logger from '../../../util/logger.js'
import group from '../../base-device/plugins/group.js'
import tv from './tv.js'

// A TV that does not answer must not hold up the end of the worker.
const FAREWELL_MS = 3000

/** Every user finds the TV switched on and at its home screen. */
export default syrup.serial()
    .dependency(group)
    .dependency(tv)
    .define((options, group, {driver}) => {
        const log = logger.createLogger('tv-device:plugins:session')

        /** @type {Promise<unknown>} */
        let leaving = Promise.resolve()
        group.on('join', () => {
            driver.begin().catch(error => log.warn('Could not get the TV ready: %s', error.message))
        })
        group.on('leave', () => {
            leaving = driver.end().catch(error => log.warn('Could not leave the open app: %s', error.message))
        })
        // The group plugin was asked before this one, and has ended the session of whoever uses the TV.
        lifecycle.observe(async() => {
            await Promise.race([leaving, delay(FAREWELL_MS)])
            driver.close()
        })
    })
