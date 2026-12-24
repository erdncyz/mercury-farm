import {BasePlugin} from '@appium/base-plugin'
import {RemoteSessions, sessionIdOf} from './adb.js'

export {sessionIdOf}

// Appium creates separate plugin instances for new and running sessions.
const sessions = new RemoteSessions()

export class MercuryPlugin extends BasePlugin {
    async createSession(next, driver, ...args) {
        const {serial, id, result} = await sessions.start(args, next)
        if (serial && id) {
            this.log.info(`Connected the Mercury remote ADB endpoint ${serial}`)
        }
        else if (serial) {
            this.log.info(`No session started on the Mercury remote ADB endpoint ${serial}`)
        }
        return result
    }

    async deleteSession(next, driver, sessionId) {
        try {
            return await next()
        }
        finally {
            await this.disconnect(sessionId ?? driver?.sessionId)
        }
    }

    // Appium ends a session itself when its client says nothing for too long, and does not call
    // deleteSession then. The device would stay reserved: ADB tools on this Mac keep using the connection.
    async onUnexpectedShutdown(driver) {
        const id = driver.sessionId
        sessions.whenCleanedUp(driver)
            .then(() => this.disconnect(id))
            .catch(err => this.log.warn(`Could not disconnect the device of session ${id}: ${err.message}`))
    }

    async disconnect(sessionId) {
        const serial = await sessions.end(sessionId)
        if (serial) {
            this.log.info(`Disconnected the Mercury remote ADB endpoint ${serial}`)
        }
    }
}
