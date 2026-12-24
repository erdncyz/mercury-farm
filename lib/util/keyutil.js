import util from 'util'
import {KeyCodesMap} from '@u4/adbkit'

// Muting means the sound. The key that Android calls so switches the microphone off.
const OTHER_NAMES = new Map([['mute', 'volume_mute']])

export const namedKey = function(/** @type {string} */ name) {
    const keyCode = 'KEYCODE_' + (OTHER_NAMES.get(name) || name).toUpperCase()
    if (!(keyCode in KeyCodesMap)) {
        throw new Error(util.format('Unknown key "%s"', name))
    }
    // @ts-ignore
    return KeyCodesMap[keyCode]
}
export default {
    namedKey
}
