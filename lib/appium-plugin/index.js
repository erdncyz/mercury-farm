import {BasePlugin} from '@appium/base-plugin'
import {prepareRemoteAdb} from './adb.js'

export class MercuryPlugin extends BasePlugin {
    async createSession(next, driver, ...args) {
        const serial = await prepareRemoteAdb(args)
        if (serial) {
            this.log.info(`Connected the Mercury remote ADB endpoint ${serial}`)
        }
        return await next()
    }
}
