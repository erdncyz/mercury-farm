import {MongoServerError} from 'mongodb'

/**
 * Keep the first title for each fingerprint. Match the original array on
 * write so a concurrent edit cannot be overwritten during an upgrade.
 * @param {import('mongodb').Collection} users
 * @param {{warn: (message: string) => void}} log
 */
export async function migrateAdbKeys(users, log) {
    const candidates = users.find({'adbKeys.1': {$exists: true}}, {projection: {adbKeys: 1}})
    for await (const {_id, adbKeys} of candidates) {
        if (!Array.isArray(adbKeys)) {
            continue
        }
        const seen = new Set()
        const unique = adbKeys.filter(key => {
            if (typeof key?.fingerprint !== 'string' || !key.fingerprint) {
                return true
            }
            if (seen.has(key.fingerprint)) {
                return false
            }
            seen.add(key.fingerprint)
            return true
        })
        if (unique.length !== adbKeys.length) {
            const result = await users.updateOne({_id, adbKeys}, {$set: {adbKeys: unique}})
            if (!result.matchedCount) {
                log.warn('ADB keys changed during migration. Run migrate again.')
            }
        }
    }

    // The index enforces ownership across accounts. Within one account
    // insertUserAdbKey must still guard the array update.
    try {
        await users.createIndex({'adbKeys.fingerprint': 1}, {
            unique: true,
            partialFilterExpression: {'adbKeys.fingerprint': {$type: 'string'}}
        })
    }
    catch (err) {
        if (!(err instanceof MongoServerError) || err.code !== 11000) {
            throw err
        }
        log.warn('ADB fingerprint ownership conflict. Resolve shared keys and rerun migrate to enable the unique index.')
    }
}
