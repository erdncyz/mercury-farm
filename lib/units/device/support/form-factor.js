import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import adb from './adb.js'
import properties from './properties.js'

const FEATURES_TIMEOUT_MS = 10000

// Android TV and Google TV report leanback, older TVs the television type and Fire TV its own feature.
const TV_FEATURE = /^feature:(android\.software\.leanback|android\.hardware\.type\.television|amazon\.hardware\.fire_tv)\s*$/m

export const isTvCharacteristic = (characteristics = '') =>
    characteristics.split(',').some(name => name.trim() === 'tv')

export const hasTvFeature = features => TV_FEATURE.test(features)

/** What kind of device this is, where that changes how Mercury drives it. */
export default syrup.serial()
    .dependency(adb)
    .dependency(properties)
    .define(async(options, adb, properties) => {
        const log = logger.createLogger('device:support:form-factor')

        const readFeatures = async() => {
            let timer
            try {
                return String(await Promise.race([
                    adb.getDevice(options.serial).execOut('pm list features', 'utf8'),
                    new Promise((resolve, reject) => {
                        timer = setTimeout(reject, FEATURES_TIMEOUT_MS, new Error('no answer from the package manager'))
                    })
                ]))
            }
            catch (/** @type {any} */ err) {
                log.warn('Could not read the device features, driving it as a phone: %s', err?.message || err)
                return ''
            }
            finally {
                clearTimeout(timer)
            }
        }

        const tv = isTvCharacteristic(properties['ro.build.characteristics']) || hasTvFeature(await readFeatures())
        if (tv) {
            log.info('This device is a TV')
        }
        return {tv}
    })
