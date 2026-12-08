import {v4 as uuidv4} from 'uuid'
import db from '../../index.js'
import logger from '../../../util/logger.js'

const log = logger.createLogger('dbapi:usage')

export const USAGE_ACTIVE = 'active'
export const USAGE_COMPLETED = 'completed'

const MAX_RESULTS = 5000

const collection = () => db.collection('deviceUsage')

let indexesReady = null
const ensureIndexes = () => {
    if (!indexesReady) {
        indexesReady = Promise.all([
            collection().createIndex({serial: 1, status: 1}),
            collection().createIndex({startTime: -1}),
            collection().createIndex({endTime: -1})
        ]).catch(err => {
            indexesReady = null
            log.warn('Failed to create usage indexes: %s', err instanceof Error ? err.message : String(err))
        })
    }
    return indexesReady
}

// Join/leave messages for the same device are handled concurrently by the
// processor; chain them per serial so a fast leave never overtakes its join.
const queues = new Map()
const serialize = (serial, task) => {
    const previous = queues.get(serial) || Promise.resolve()
    const next = previous.then(task, task)
    const tail = next.catch(() => null)
    queues.set(serial, tail)
    tail.then(() => {
        if (queues.get(serial) === tail) {
            queues.delete(serial)
        }
    })
    return next
}

/** Machine IP/host the device is served from, taken from its screen URL. */
export const hostFromUrl = (url) => {
    if (!url) {
        return null
    }
    try {
        return new URL(url).hostname || null
    }
    catch {
        const match = /^[a-z]+:\/\/([^/:]+)/i.exec(url)
        return match ? match[1] : null
    }
}

const secondsBetween = (start, end) =>
    Math.max(0, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 1000))

const closeSession = (session, endTime, reason) =>
    collection().updateOne(
        {id: session.id, status: USAGE_ACTIVE},
        {
            $set: {
                status: USAGE_COMPLETED,
                endTime: endTime,
                durationSeconds: secondsBetween(session.startTime, endTime),
                endReason: reason || null
            }
        }
    )

/**
 * Open a usage session when a user takes a device. A repeated join by the same
 * owner keeps the running session; a different owner closes it first.
 */
export const startUsageSession = (serial, owner, usage, startTime = new Date()) => {
    if (!serial || !owner?.email) {
        return Promise.resolve(null)
    }
    return serialize(serial, async() => {
        try {
            await ensureIndexes()
            const active = await collection().findOne({serial: serial, status: USAGE_ACTIVE})
            if (active && active.userEmail === owner.email && active.groupId === (owner.group || null)) {
                return active
            }
            if (active) {
                await closeSession(active, startTime, 'replaced')
            }

            const device = await db.devices.findOne({serial: serial})
            const session = {
                id: uuidv4(),
                serial: serial,
                deviceName: device?.marketName || device?.model || device?.name || null,
                model: device?.model || null,
                platform: device?.platform || null,
                version: device?.version || null,
                host: hostFromUrl(device?.display?.url) || hostFromUrl(device?.provider?.screenWsUrlPattern),
                provider: device?.provider?.name || null,
                userEmail: owner.email,
                userName: owner.name || null,
                groupId: owner.group || null,
                usage: usage || null,
                startTime: startTime,
                endTime: null,
                durationSeconds: 0,
                status: USAGE_ACTIVE,
                endReason: null
            }
            await collection().insertOne(session)
            return session
        }
        catch (err) {
            log.error('Failed to start usage session for "%s": %s', serial, err instanceof Error ? err.message : String(err))
            return null
        }
    })
}

/** Close the running usage session of a device, if any. */
export const finishUsageSession = (serial, reason, endTime = new Date()) => {
    if (!serial) {
        return Promise.resolve(null)
    }
    return serialize(serial, async() => {
        try {
            const active = await collection().findOne({serial: serial, status: USAGE_ACTIVE})
            if (!active) {
                return null
            }
            await closeSession(active, endTime, reason)
            return active
        }
        catch (err) {
            log.error('Failed to finish usage session for "%s": %s', serial, err instanceof Error ? err.message : String(err))
            return null
        }
    })
}

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * @param {{from: Date, to: Date, email?: string, serial?: string, host?: string}} filter
 * @param {boolean} includeActive
 */
const buildQuery = (filter, includeActive) => {
    const completedInRange = {status: USAGE_COMPLETED, endTime: {$gte: filter.from}}
    const query = {
        startTime: {$lte: filter.to},
        $or: includeActive ? [completedInRange, {status: USAGE_ACTIVE}] : [completedInRange]
    }
    if (filter.email) {
        const pattern = {$regex: escapeRegex(filter.email), $options: 'i'}
        query.$and = [{$or: [{userEmail: pattern}, {userName: pattern}]}]
    }
    if (filter.serial) {
        const pattern = {$regex: escapeRegex(filter.serial), $options: 'i'}
        query.$and = [...(query.$and || []), {$or: [{serial: pattern}, {deviceName: pattern}]}]
    }
    if (filter.host) {
        query.host = filter.host
    }
    return query
}

/**
 * Sessions overlapping [from, to]. `usageSeconds` is the part of the session
 * that falls inside the range; active sessions are counted up to now.
 */
export const getUsageSessions = async(filter, includeActive = true) => {
    await ensureIndexes()
    const now = new Date()
    const sessions = await collection()
        .find(buildQuery(filter, includeActive), {projection: {_id: 0}})
        .sort({startTime: -1})
        .limit(MAX_RESULTS)
        .toArray()

    return sessions.map(session => {
        const isActive = session.status === USAGE_ACTIVE
        const end = isActive ? now : session.endTime
        const clippedStart = Math.max(new Date(session.startTime).getTime(), filter.from.getTime())
        const clippedEnd = Math.min(new Date(end).getTime(), filter.to.getTime())
        return {
            ...session,
            durationSeconds: isActive ? secondsBetween(session.startTime, now) : session.durationSeconds,
            usageSeconds: Math.max(0, Math.round((clippedEnd - clippedStart) / 1000))
        }
    })
}

export const getUsageHosts = async() => {
    const hosts = await collection().distinct('host')
    return hosts.filter(Boolean).sort()
}

export const getUsageSession = (id) => collection().findOne({id: id}, {projection: {_id: 0}})

export const deleteUsageSession = (id) => collection().deleteOne({id: id, status: USAGE_COMPLETED})

/** Delete completed sessions matching the filter; running sessions are kept. */
export const deleteUsageSessions = (filter) => collection().deleteMany(buildQuery(filter, false))
