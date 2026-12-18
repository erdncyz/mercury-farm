import {BasePlugin} from '@appium/base-plugin'
import {prepareRemoteAdb, releaseRemoteAdb} from './adb.js'

// Appium creates separate plugin instances for new and running sessions.
const remoteSessions = new Map()

export function sessionIdOf(result) {
    const value = result?.value ?? result
    return Array.isArray(value) && typeof value[0] === 'string' ? value[0] : null
}

export class MercuryPlugin extends BasePlugin {
    async createSession(next, driver, ...args) {
        const serial = await prepareRemoteAdb(args)
        if (serial) {
            this.log.info(`Connected the Mercury remote ADB endpoint ${serial}`)
        }
        const result = await next()
        const id = sessionIdOf(result)
        if (serial && id) {
            remoteSessions.set(id, serial)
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
