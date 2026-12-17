import {ObjectId} from 'mongodb'

const week = 7 * 86400
const levels = ['', '', '', 'INFO', 'INFO', 'WARN', 'ERROR', 'FATAL']
const limit = 100
const capacity = 150000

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
        const level = levels[entry.priority]
        if (!level) {
            return
        }
        // Reserve space for failures when a noisy device floods the queue.
        if (queue.length >= (entry.priority < 5 ? 150 : 250)) {
            dropped++
            return
        }
        queue.push({
            _id: new ObjectId(),
            time: new Date(),
            level,
            serial: clean(entry.serial, 100),
            source: clean(entry.tag, 100),
            message: clean(entry.message, 1400)
        })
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

        const since = new Date(Date.now() - Number(hours) * 3600000)
        const filter = {time: {$gte: since}, _id: {$gte: ObjectId.createFromTime(Math.floor(since.getTime() / 1000))}}
        if (before) {
            filter._id.$lt = new ObjectId(before)
        }
        if (level) {
            filter.level = level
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
        try {
            const rows = await collection.find(filter, {maxTimeMS: 1500}).sort({_id: -1}).limit(limit + 1).toArray()
            return res.json({rows: rows.slice(0, limit).map(({_id, ...row}) => ({id: _id, ...row})), more: rows.length > limit})
        }
        catch {
            res.status(503).json({message: 'Logs unavailable. Try a shorter time range.'})
        }
    }
}
