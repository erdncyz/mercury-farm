import {Idb} from './native/idb.js'
import {FastInput} from './native/fast-input.js'
import {TvDevice} from './native/tv-device.js'
import {createTvDevice} from './util/apple-tv.js'
import {getUri} from './util/iosutil.js'
import {usesWdaManualControl} from './wda/manual.js'

const MEASURE_TIMEOUT_MS = 10000

/**
 * Before iOS 27 an iPhone tells CoreDevice nothing about its display, and without a size no touch finds its
 * place. WebDriverAgent runs by the time anybody asks, and also measures a phone that is locked.
 *
 * @param {{wdaHost: string, wdaPort: number}} options
 */
const createWdaDevice = ({wdaHost, wdaPort}) => ({
    display: async() => {
        const response = await fetch(`${getUri(wdaHost, wdaPort)}/wda/screen`, {signal: AbortSignal.timeout(MEASURE_TIMEOUT_MS)})
        const {screenSize: {width = 0, height = 0} = {}, scale} = (await response.json()).value || {}
        if (!width || !height || !scale) {
            throw new Error('WebDriverAgent did not measure the display')
        }
        return {
            width: Math.round(width * scale),
            height: Math.round(height * scale),
            scale,
            // Which of the two sides is up becomes known with the first session.
            rotation: width > height ? 90 : 0
        }
    },
    close() {}
})

/**
 * What measures the display of a device and, where WebDriverAgent is not needed for it, takes its input.
 *
 * @param {any} options
 */
export const createDevice = options => {
    const usesWda = usesWdaManualControl(options)
    if (options.tv) {
        return usesWda ? createTvDevice() : new TvDevice(options.serial)
    }
    if (options.isSimulator) {
        return new Idb(options.serial, {foldable: options.foldable})
    }
    return usesWda ? createWdaDevice(options) : new FastInput(options.serial)
}
