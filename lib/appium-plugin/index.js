import {BasePlugin} from '@appium/base-plugin'
import {createRemoteSession, releaseRemoteAdb, sessionIdOf} from './adb.js'

export {sessionIdOf}

// Appium creates separate plugin instances for new and running sessions.
const remoteSessions = new Map()

export class MercuryPlugin extends BasePlugin {
    async createSession(next, driver, ...args) {
        const {serial, id, result} = await createRemoteSession(args, next)
        if (serial && id) {
            this.log.info(`Connected the Mercury remote ADB endpoint ${serial}`)
            remoteSessions.set(id, serial)
        }
        else if (serial) {
            this.log.info(`No session started; disconnected the Mercury remote ADB endpoint ${serial}`)
        }
        return result
    }

    async deleteSession(next, driver, sessionId) {
        try {
            return await next()
        }
        finally {
            const id = sessionId ?? driver?.sessionId
            const serial = remoteSessions.get(id)
            remoteSessions.delete(id)
            if (serial) {
                await releaseRemoteAdb(serial)
                this.log.info(`Disconnected the Mercury remote ADB endpoint ${serial}`)
            }
        }
    }
}
