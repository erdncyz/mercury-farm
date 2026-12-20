// Android market names were stored with the trailing newline of `adb shell`
// output ("Galaxy S25+\n"). New names are trimmed in devutil; this cleans the
// names already saved in devices, usage sessions and build snapshots.
const TRAILING_SPACE = /^\s|\s$/

const trimmed = field => ({$trim: {input: field}})

/**
 * @param {import('mongodb').Db} db
 * @param {{info: Function, warn: Function}} log
 */
export async function migrateDeviceNames(db, log) {
    const steps = [
        ['devices', {marketName: TRAILING_SPACE}, [{$set: {marketName: trimmed('$marketName')}}]],
        ['deviceUsage', {deviceName: TRAILING_SPACE}, [{$set: {deviceName: trimmed('$deviceName')}}]],
        ['builds', {'devices.marketName': TRAILING_SPACE}, [{$set: {devices: {$map: {
            input: '$devices',
            as: 'device',
            in: {$cond: [
                {$eq: [{$type: '$$device.marketName'}, 'string']},
                {$mergeObjects: ['$$device', {marketName: trimmed('$$device.marketName')}]},
                '$$device'
            ]}
        }}}}]]
    ]
    for (const [name, filter, update] of steps) {
        try {
            const {modifiedCount} = await db.collection(name).updateMany(filter, update)
            if (modifiedCount) {
                log.info('Trimmed device names in %d %s records', modifiedCount, name)
            }
        }
        catch (err) {
            // Cosmetic data only: never block startup on it.
            log.warn('Could not trim device names in %s: %s', name, err instanceof Error ? err.message : String(err))
        }
    }
}
