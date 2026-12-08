import * as apiutil from '../../../util/apiutil.js'
import UsageModel from '../../../db/models/usage/index.js'

const parseDate = (value, fallback) => {
    if (!value) {
        return fallback
    }
    const date = new Date(/^\d+$/.test(String(value)) ? Number(value) : value)
    return Number.isNaN(date.getTime()) ? null : date
}

/**
 * Filters shared by list and bulk delete. Defaults to today until now.
 * @param {any} req
 */
const readFilter = (req) => {
    const now = new Date()
    const startOfDay = new Date(now)
    startOfDay.setHours(0, 0, 0, 0)

    const from = parseDate(req.query.from, startOfDay)
    const to = parseDate(req.query.to, now)
    if (!from || !to || from > to) {
        return null
    }
    return {
        from: from,
        to: to,
        email: (req.query.email || '').toString().trim(),
        serial: (req.query.serial || '').toString().trim(),
        host: (req.query.host || '').toString().trim()
    }
}

/**
 * Device usage sessions (who used which device and for how long). Admin only.
 * @param {any} req
 * @param {any} res
 */
async function getUsage(req, res) {
    const filter = readFilter(req)
    if (!filter) {
        return apiutil.respond(res, 400, 'Bad Request (invalid from/to range)')
    }
    const includeActive = req.query.active !== false && req.query.active !== 'false'

    try {
        const [sessions, hosts] = await Promise.all([
            UsageModel.getUsageSessions(filter, includeActive),
            UsageModel.getUsageHosts()
        ])
        res.json({
            success: true,
            description: 'Device usage sessions',
            from: filter.from,
            to: filter.to,
            hosts: hosts,
            sessions: sessions
        })
    }
    catch (err) {
        apiutil.internalError(res, 'Failed to get usage sessions: ', err instanceof Error ? err.stack : String(err))
    }
}

/**
 * Delete one completed usage session. Admin only.
 * @param {any} req
 * @param {any} res
 */
async function deleteUsageSession(req, res) {
    try {
        const session = await UsageModel.getUsageSession(req.params.id)
        if (!session) {
            return apiutil.respond(res, 404, 'Not Found (usage session)')
        }
        if (session.status !== 'completed') {
            return apiutil.respond(res, 403, 'Forbidden (usage session is still active)')
        }
        await UsageModel.deleteUsageSession(req.params.id)
        apiutil.respond(res, 200, 'Deleted (usage session)')
    }
    catch (err) {
        apiutil.internalError(res, 'Failed to delete usage session: ', err instanceof Error ? err.stack : String(err))
    }
}

/**
 * Delete completed usage sessions matching the filter. Admin only.
 * @param {any} req
 * @param {any} res
 */
async function deleteUsageSessions(req, res) {
    const filter = readFilter(req)
    if (!filter) {
        return apiutil.respond(res, 400, 'Bad Request (invalid from/to range)')
    }
    try {
        const result = await UsageModel.deleteUsageSessions(filter)
        apiutil.respond(res, 200, 'Deleted (usage sessions)', {deletedCount: result?.deletedCount || 0})
    }
    catch (err) {
        apiutil.internalError(res, 'Failed to delete usage sessions: ', err instanceof Error ? err.stack : String(err))
    }
}

export {getUsage, deleteUsageSession, deleteUsageSessions}
export default {getUsage, deleteUsageSession, deleteUsageSessions}
