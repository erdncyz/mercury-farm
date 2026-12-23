import {ObjectId} from 'mongodb'

const week = 7 * 86400
const levels = ['WARN', 'ERROR', 'FATAL']
const warnPriority = 5
const limit = 100
const capacity = 150000
// Bars in the Logs page volume chart, spread evenly over the chosen time range.
const volumeBuckets = 40

// Keep sensitive lines out of the database, including multiline request dumps.
function clean(value, length) {
    const text = String(value ?? '').slice(0, length).replace(/\x1b\[[0-9;]*m/g, '')
    if (/authorization|bearer\s|password|passwd|secret|cookie|token|jwt|api[-_ ]?key|private key|credential|mongodb(?:\+srv)?:\/\/|eyJ[\w-]+\.[\w-]+|:\/\/[^/\s]+@/i.test(text)) {
        return '[redacted]'
    }
    return text.replace(/(https?:\/\/[^\s?]+)\?\S+/gi, '$1?[redacted]')
}

export function createLogBuffer(collection) {
    let queue = []
    let writing = false
    let dropped = 0

    function record(entry) {
        const level = levels[entry.priority - warnPriority]
        if (!level) {
            return
        }
        // Reserve space for failures when a noisy device floods the queue.
        if (queue.length >= (level === 'WARN' ? 150 : 250)) {
            dropped++
            return
        }
        const message = clean(entry.message, 1400)
        const row = {
            _id: new ObjectId(),
            time: new Date(),
            level,
            serial: clean(entry.serial, 100),
            source: clean(entry.tag, 100),
            message
        }
        // Shown when a row on the Logs page is opened.
        if (entry.pid) {
            row.pid = Number(entry.pid)
        }
        if (entry.origin) {
            row.origin = String(entry.origin).slice(0, 200)
        }
        if (entry.details) {
            row.details = message === '[redacted]' ? message : clean(entry.details, 4000)
        }
        queue.push(row)
    }

    async function flush() {
        if (writing || (!queue.length && !dropped)) {
            return
        }
        writing = true
        const rows = queue
        queue = []
        const skipped = dropped
        if (dropped) {
            rows.push({time: new Date(), level: 'WARN', serial: '', source: 'logs', message: `${dropped} log entries skipped`})
            dropped = 0
        }
        try {
            await collection.insertMany(rows, {ordered: false})
        }
        catch {
            // Do not retry indefinitely or feed storage failures back to the logger.
            dropped += rows.length + (skipped ? skipped - 1 : 0)
        }
        finally {
            writing = false
        }
    }
    return {record, flush}
}

export async function prepareLogs(collection) {
    await collection.createIndex({time: 1}, {expireAfterSeconds: week})
    await collection.createIndex({serial: 1, _id: -1})
    await collection.createIndex({level: 1, _id: -1})
    await collection.createIndex({source: 1, _id: -1})
}

// MongoDB 7.0 cannot combine TTL with a capped collection.
export async function trimLogs(collection) {
    if (await collection.estimatedDocumentCount() <= capacity) {
        return
    }
    const cutoff = await collection.find({}, {projection: {_id: 1}}).sort({_id: -1}).skip(capacity).limit(1).next()
    if (cutoff) {
        await collection.deleteMany({_id: {$lte: cutoff._id}})
    }
}

export function startLogs(collection, logger, unit) {
    const {record, flush} = createLogBuffer(collection)
    logger.on('entry', record)
    record({tag: unit, priority: 3, message: 'Service started'})
    setInterval(flush, 5000).unref()
    if (unit === 'api') {
        const report = () => process.stderr.write('Mercury log maintenance failed\n')
        prepareLogs(collection).catch(report)
        setInterval(() => trimLogs(collection).catch(report), 60000).unref()
    }
    return record
}

export function logsHandler(collection) {
    return async(req, res) => {
        res.set('Cache-Control', 'private, no-store')
        if (req.user?.privilege !== 'admin') {
            return res.sendStatus(403)
        }
        const {before, level, serial, source, q, hours = '24'} = req.query
        if ([before, level, serial, source, q, hours].some(v => typeof v !== 'undefined' && (typeof v !== 'string' || v.length > 100)) ||
            (before && !/^[a-f\d]{24}$/i.test(before)) || (level && !levels.includes(level)) ||
            !['1', '24', '168'].includes(hours)) {
            return res.sendStatus(400)
        }

        const rangeMs = Number(hours) * 3600000
        const since = new Date(Date.now() - rangeMs)
        const bucketMs = rangeMs / volumeBuckets
        const filter = {
            level: {$in: levels},
            time: {$gte: since},
            _id: {$gte: ObjectId.createFromTime(Math.floor(since.getTime() / 1000))}
        }
        if (serial) {
            filter.serial = serial
        }
        if (source) {
            filter.source = source
        }
        if (q) {
            filter.message = {$regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i'}
        }
        // Level tabs and pagination narrow the list, never the summary.
        const page = {...filter}
        if (before) {
            page._id = {...filter._id, $lt: new ObjectId(before)}
        }
        if (level) {
            page.level = level
        }
        try {
            const [rows, groups] = await Promise.all([
                collection.find(page, {maxTimeMS: 1500}).sort({_id: -1}).limit(limit + 1).toArray(),
                collection.aggregate([
                    {$match: filter},
                    {$group: {
                        _id: {
                            level: '$level',
                            bucket: {$floor: {$divide: [{$subtract: ['$time', since]}, bucketMs]}}
                        },
                        count: {$sum: 1}
                    }}
                ], {maxTimeMS: 3000}).toArray()
            ])
            const counts = {total: 0, WARN: 0, ERROR: 0, FATAL: 0}
            // Oldest bucket first; `errors` counts ERROR and FATAL so the chart can mark failures.
            const volume = Array.from({length: volumeBuckets}, () => ({total: 0, errors: 0}))
            for (const {_id, count} of groups) {
                const groupLevel = _id?.level
                counts.total += count
                if (groupLevel && levels.includes(groupLevel)) {
                    counts[groupLevel] += count
                }
                const bucket = volume[Math.min(volumeBuckets - 1, Math.max(0, Number(_id?.bucket) || 0))]
                bucket.total += count
                if (groupLevel === 'ERROR' || groupLevel === 'FATAL') {
                    bucket.errors += count
                }
            }
            return res.json({
                rows: rows.slice(0, limit).map(({_id, ...row}) => ({id: _id, ...row})),
                more: rows.length > limit,
                counts,
                volume
            })
        }
        catch {
            res.status(503).json({message: 'Logs unavailable. Try a shorter time range.'})
        }
    }
}

export function clearLogsHandler(collection) {
    return async(req, res) => {
        res.set('Cache-Control', 'private, no-store')
        if (req.user?.privilege !== 'admin') {
            return res.sendStatus(403)
        }
        if (req.body?.confirmAll !== true || Object.keys(req.query).length) {
            return res.sendStatus(400)
        }
        try {
            const {deletedCount} = await collection.deleteMany({})
            return res.json({deletedCount})
        }
        catch {
            return res.sendStatus(503)
        }
    }
}
