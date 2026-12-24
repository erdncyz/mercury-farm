import {setTimeout as delay} from 'node:timers/promises'
import syrup from '@devicefarmer/stf-syrup'
import lifecycle from '../../../util/lifecycle.js'
import logger from '../../../util/logger.js'
import {createTv} from '../drivers/index.js'
import {TvInput} from '../support/input.js'
import {TvStore} from '../support/tv-store.js'

const RETRY_MS = 2000

export default syrup.serial()
    .define(options => {
        const log = logger.createLogger('tv-device:plugins:tv')
        const driver = createTv(options.kind, {
            host: options.host, secret: options.tvSecret, store: new TvStore(options.dataDir), ports: options.tvPorts
        })

        const attach = async() => {
            await driver.open()
            if (driver.identity?.serial !== options.serial) {
                throw new Error(`Another TV answers at ${options.host} now`)
            }
            await driver.connect()
        }

        // A short break in the network must not throw out the person who is using the TV.
        const reconnect = async() => {
            log.warn('The TV ended the connection')
            const giveUpAt = Date.now() + options.reconnectTimeout
            let reason
            while (!lifecycle.ending && Date.now() < giveUpAt) {
                try {
                    await attach()
                    log.info('Connected to the TV again')
                    return
                }
                catch (/** @type {any} */ error) {
                    reason = error.message
                    driver.close()
                    await delay(RETRY_MS)
                }
            }
            if (!lifecycle.ending) {
                // Whoever started this worker starts it again once the TV is back.
                lifecycle.fatal(`The TV is off or left the network: ${reason}`)
            }
        }

        return {
            driver,
            input: new TvInput(driver),
            start: async() => {
                await attach()
                driver.onLost = reconnect
            }
        }
    })
