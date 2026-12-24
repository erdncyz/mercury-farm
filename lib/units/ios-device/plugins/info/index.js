import * as iosutil from '../util/iosutil.js'
import syrup from '@devicefarmer/stf-syrup'
import wireutil from '../../../../wire/util.js'
import logger from '../../../../util/logger.js'
import _ from 'lodash'
import push from '../../../base-device/support/push.js'
import sub from '../../../base-device/support/sub.js'
import solo from '../../../base-device/plugins/solo.js'
import {isTvOs} from '../util/apple-tv.js'
import {WireRouter} from '../../../../wire/router.js'
import {RotationEvent, DeviceTypeMessage, SdkIosVersion, SizeIosDevice, InitializeIosDeviceState, IosDevicePorts, ProbeMessage, ProviderIosMessage, UpdateIosDevice} from '../../../../wire/wire.js'

// The browser applies rotation separately. Keep display metrics in portrait coordinates.
/** @param {{width: number, height: number}} size @param {string} deviceType */
export function displayBaseline({width, height}, deviceType) {
    return deviceType === 'Apple TV' ? {width, height} :
        {width: Math.min(width, height), height: Math.max(width, height)}
}

/**
 * The product type decides, such as iPad16,3 or a simulator's iPad-Pro-11-inch-M4-8GB: a simulator may
 * have any name, and a device too new for the list of models goes by the one that its owner gave it.
 *
 * @param {any} deviceInfo
 * @param {string} name What there is to go by when the product type is unknown
 */
export function deviceTypeOf(deviceInfo, name) {
    if (isTvOs(deviceInfo)) {
        return 'Apple TV'
    }
    return /^iPad/.test(deviceInfo.extended?.device?.ProductType || name) ? 'iPad' : 'iPhone'
}

/**
 * WDA keeps a single session, so creating one deletes any session an
 * automation client (Appium) is using. Reuse the active session when present.
 *
 * @param {{getStatus: () => Promise<any>, createSession: () => Promise<any>}} params
 * @returns {Promise<{sessionId: string, sdkVersion: string | null, reused: boolean}>}
 */
export async function resolveInfoSession({getStatus, createSession}) {
    let status = null
    try {
        status = await getStatus()
    }
    catch {
        // Fall through and create a session; that request reports real failures.
    }

    if (status?.sessionId) {
        return {
            sessionId: status.sessionId,
            sdkVersion: iosutil.deviceOsVersion(status),
            reused: true
        }
    }

    const session = await createSession()
    return {
        sessionId: session?.sessionId || session?.value?.sessionId,
        sdkVersion: iosutil.deviceOsVersion(status, session),
        reused: false
    }
}

export default syrup.serial()
    .dependency(push)
    .dependency(sub)
    .dependency(solo)
    .define(async(options, push, sub, solo) => {
        const log = logger.createLogger('device:info')


        /** @type {{width?: number, height?: number, scale?: number}} */
        const extendedInfo = {}

        log.info('device.name: ' + options.deviceName)

        let osName = options.deviceInfo.os_version.split(' ')[0]
        let osVersion = options.deviceInfo.os_version.split(' ')[1]

        const serviceData = {hasAPNS: true}
        const wsUrl = _.template(options.screenWsUrlPattern || '')({
            publicIp: options.publicIp,
            publicPort: options.screenPort,
            serial: options.serial
        })

        push.send([
            wireutil.global,
            wireutil.pack(InitializeIosDeviceState, {
                serial: options.serial,
                status: wireutil.toDeviceStatus('device'),
                provider: ProviderIosMessage.create({
                    channel: solo.channel,
                    name: options.provider,
                    screenWsUrlPattern: wsUrl
                }),
                ports: IosDevicePorts.create({
                    screenPort: options.screenPort,
                    connectPort: options.mjpegPort
                }),
                options: UpdateIosDevice.create({
                    id: options.serial,
                    name: options.deviceName,
                    platform: osName,
                    architecture: options.deviceInfo.architecture,
                    sdk: osVersion,
                    service: serviceData
                })
            })
        ])

        const deviceType = deviceTypeOf(options.deviceInfo, options.deviceName)
        let refreshing
        const refresh = async() => {
            const display = await options.nativeDevice.display()
            const {rotation, scale} = display
            const {width, height} = displayBaseline(display, deviceType)
            if (options.display?.rotation !== rotation) {
                push.send([wireutil.global, wireutil.pack(RotationEvent, {serial: options.serial, rotation})])
            }
            options.display = display
            if (width !== extendedInfo.width || height !== extendedInfo.height || scale !== extendedInfo.scale) {
                Object.assign(extendedInfo, {width, height, scale})
                options.deviceInfo.screenSize = extendedInfo
                push.send([wireutil.global, wireutil.pack(SizeIosDevice, {id: options.serial, ...extendedInfo})])
            }
            return display
        }
        options.refreshDisplay = () => refreshing ??= refresh().finally(() => {
            refreshing = null
        })
        const measure = () => options.refreshDisplay()
            .catch(error => log.warn('The display could not be measured: %s', error.message))
        const init = () => {
            push.send([wireutil.global, wireutil.pack(DeviceTypeMessage, {serial: options.serial, type: deviceType})])
            push.send([wireutil.global, wireutil.pack(SdkIosVersion, {id: options.serial, sdkVersion: osVersion})])
            // Automation must remain available even if the manual helper is missing.
            measure()
        }

        // Re-report the stored screen size on demand (display.refresh from the
        // UI). Restores display.width/height in DB if they ever get corrupted,
        // which would otherwise silently break touch input.
        const reportSize = () => {
            const {width, height, scale} = extendedInfo
            if (!width || !height || !scale) {
                // Never measured (the screen helper was missing at start): measure now.
                measure()
            }
            else {
                log.info('Re-reporting device size')
                push.send([
                    wireutil.global,
                    wireutil.pack(SizeIosDevice, {id: options.serial, height, width, scale})
                ])
            }
        }
        sub.on('message', new WireRouter()
            .on(ProbeMessage, reportSize)
            .handler())

        return {
            init, extendedInfo, reportSize
        }
    })
