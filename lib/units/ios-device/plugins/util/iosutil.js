import logger from '../../../../util/logger.js'
import bluebird from 'bluebird'
import _ from 'lodash'
const {Promise} = bluebird
const log = logger.createLogger('iosutil')

import devices from './devices.json' with {type: 'json'}

// /status reports the Xcode SDK separately from the installed OS.
// WDA session capabilities use sdkVersion for the device system version.
/** @param {any} status @param {any} [session] */
export function deviceOsVersion(status, session = null) {
    return status?.value?.os?.version || session?.value?.os?.version ||
        session?.value?.capabilities?.sdkVersion || status?.value?.os?.sdkVersion || null
}

/**
 * @param {any} orientation
 */
export function isLandscapeOrientation(orientation) {
    return orientation === 'LANDSCAPE' || orientation === 'UIA_DEVICE_ORIENTATION_LANDSCAPERIGHT'
}

// Their W3C codes, which WebDriverAgent presses as the keys of a hardware keyboard.
/** @type {Record<string, string>} */
const W3C_KEYS = {
    page_up: '\uE00E', page_down: '\uE00F', move_end: '\uE010', move_home: '\uE011', forward_del: '\uE017',
    f1: '\uE031', f2: '\uE032', f3: '\uE033', f4: '\uE034', f5: '\uE035', f6: '\uE036',
    f7: '\uE037', f8: '\uE038', f9: '\uE039', f10: '\uE03A', f11: '\uE03B', f12: '\uE03C'
}

/**
 * @param {string} key key from wire
 * @returns {string | null} string to send to wda
 */
export function asciiparser(key) {
    if (Object.hasOwn(W3C_KEYS, key)) {
        return W3C_KEYS[key]
    }
    switch (key) {
    case 'tab':
        return '\x09'
    case 'enter':
        return '\r'
    case 'del':
        return '\x08'
        // Disable keys (otherwise it sends the first character of key string on default case)
    case 'dpad_left':
        return '\v'
    case 'dpad_up':
        return '\0'
    case 'dpad_right':
        return '\f'
    case 'dpad_down':
        return '\x18'
    case 'caps_lock':
    case 'num_lock':
    case 'insert':
    case 'menu':
    case 'home':
        return null
    case 'escape':
        return '\uE00C'
    default:
        return key
    }
}

/** @typedef {'PORTRAIT' | 'LANDSCAPE' | 'UIA_DEVICE_ORIENTATION_LANDSCAPERIGHT' | 'UIA_DEVICE_ORIENTATION_PORTRAIT_UPSIDEDOWN'} Orientation */

/**
 * @param {number} degree angle
 * @returns {Orientation | null} orientation for WDA
 */
export function degreesToOrientation(degree) {
    switch (degree) {
    case 0:
        return 'PORTRAIT'
    case 90:
        return 'LANDSCAPE'
    case 180:
        return 'UIA_DEVICE_ORIENTATION_PORTRAIT_UPSIDEDOWN'
    case 270:
        return 'UIA_DEVICE_ORIENTATION_LANDSCAPERIGHT'
    }
    return null
}


/**
 * @param {Orientation} orientation orientation from wda
 * @returns {number} Angle of rotation
 */
// eslint is not aware of typescript

export function orientationToDegrees(orientation) {
    switch (orientation) {
    case 'PORTRAIT':
        return 0
    case 'LANDSCAPE':
        return 90
    case 'UIA_DEVICE_ORIENTATION_PORTRAIT_UPSIDEDOWN':
        return 180
    case 'UIA_DEVICE_ORIENTATION_LANDSCAPERIGHT':
        return 270
    }
}

/**
 * @param {any} orientation
 * @param {{ fromX: number; fromY: number; toX: number; toY: number; duration: any; }} params
 * @param {{ width: number; height: number; }} deviceSize
 */
export function swipe(orientation, params, deviceSize) {
    switch (orientation) {
    case 'PORTRAIT':
        return {
            fromX: params.fromX * deviceSize.width,
            fromY: params.fromY * deviceSize.height,
            toX: params.toX * deviceSize.width,
            toY: params.toY * deviceSize.height,
            duration: params.duration
        }
    case 'LANDSCAPE':
    case 'UIA_DEVICE_ORIENTATION_LANDSCAPERIGHT':
        return {
            fromX: params.fromX * deviceSize.height,
            fromY: params.fromY * deviceSize.width,
            toX: params.toX * deviceSize.height,
            toY: params.toY * deviceSize.width,
            duration: params.duration
        }
    default:
        return {
            fromX: params.fromX * deviceSize.width,
            fromY: params.fromY * deviceSize.height,
            toX: params.toX * deviceSize.width,
            toY: params.toY * deviceSize.height,
            duration: params.duration
        }
    }
}

/**
 * @param {any} host
 * @param {any} port
 */
export function getUri(host, port) {
    return `http://${host}:${port}`
}

/**
 * @param {any} state
 */
export function batteryState(state) {
    switch (state) {
    case 0:
        return 'full'
    case 1:
        return 'unplugged'
    case 2:
        return 'charging'
    case 3:
        return 'full'
    default:
        return 'unknown'
    }
}

/**
 * @param {number | string} level
 */
export function batteryLevel(level) {
    switch (level) {
    case -1:
        return 1
    default:
        if (typeof level === 'string') {
            return Math.round(parseInt(level, 10))
        }
        else {
            return Math.round(level)
        }
    }
}

const deviceById = _.keyBy(devices, 'device_id')
const recentDeviceNames = {
    'iPhone17,5': 'iPhone 16e',
    'iPhone18,1': 'iPhone 17 Pro',
    'iPhone18,2': 'iPhone 17 Pro Max',
    'iPhone18,3': 'iPhone 17',
    'iPhone18,4': 'iPhone Air',
    'iPhone18,5': 'iPhone 17e'
}

/**
 * @param {string} identifier
 * @returns {string | null} device family name
 */
export function getModelName(identifier) {
    if (recentDeviceNames[identifier]) {
        return recentDeviceNames[identifier]
    }
    const deviceInfo = deviceById[identifier]
    if(deviceInfo) {
        const family = deviceInfo.full_family || `${identifier} (unknown full family)`
        // The list calls an Apple TV just "4K (3rd Gen)".
        return /^AppleTV/.test(identifier) && !/Apple ?TV/.test(family) ? `Apple TV ${family}` : family
    }
    return null
}
