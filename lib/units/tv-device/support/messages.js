import wireutil from '../../../wire/util.js'
import {CapabilitiesMessage, DeviceDisplayMessage, DeviceIdentityMessage, DevicePhoneMessage} from '../../../wire/wire.js'

/**
 * @typedef {{
 *   serial: string, platform: string, manufacturer: string, model: string, marketName: string, product: string,
 *   version: string, macAddress: string, width: number, height: number
 * }} TvIdentity
 */

/**
 * What the device list shows about a TV.
 *
 * @param {TvIdentity} identity
 * @param {string} url where its screen is served, empty until it is
 */
export const describeTv = (identity, url) => [
    wireutil.pack(DeviceIdentityMessage, {
        serial: identity.serial,
        platform: identity.platform,
        manufacturer: identity.manufacturer,
        model: identity.model,
        version: identity.version,
        abi: '',
        sdk: '',
        display: DeviceDisplayMessage.create({
            id: 0, width: identity.width, height: identity.height, rotation: 0,
            xdpi: 0, ydpi: 0, fps: 0, density: 0, secure: false, url
        }),
        phone: DevicePhoneMessage.create({}),
        product: identity.product,
        marketName: identity.marketName,
        macAddress: identity.macAddress
    }),
    // A click on the picture presses the button for that side of the screen.
    wireutil.pack(CapabilitiesMessage, {serial: identity.serial, hasTouch: true, hasCursor: false, tv: true})
]

/**
 * Does what a request asks for and answers it. What went wrong is told in full sentences: they
 * reach the page, the API and the log alike.
 *
 * @param {{serial: string, push: any, log: any}} options
 */
export const createAnswer = ({serial, push, log}) =>

    /**
     * @param {string} channel
     * @param {string} task what is done, for the log
     * @param {(progress: (status: string, percent: number) => void) => any} work its result is sent back
     * @param {string} [done]
     */
    async(channel, task, work, done = 'success') => {
        const reply = wireutil.reply(serial)
        try {
            const result = await work((status, percent) => push.send([channel, reply.progress(status, percent)]))
            push.send([channel, reply.okay(done, result)])
        }
        catch (/** @type {any} */ error) {
            log.warn('%s failed: %s', task, error.message)
            push.send([channel, reply.fail(error.message)])
        }
    }
