const TV_INFO_PORT = 8001

/**
 * What a Samsung TV tells every device on its network about itself: `modelName`, `resolution`, `wifiMac`,
 * `developerMode` ("0" or "1") and `developerIP`. Empty for a TV that is off and for emulators.
 * @param {string} host
 * @returns {Promise<Record<string, string>>}
 */
export const readTvInfo = async(host) => {
    try {
        const response = await fetch(`http://${host}:${TV_INFO_PORT}/api/v2/`, {signal: AbortSignal.timeout(3000)})
        return (await response.json()).device || {}
    }
    catch {
        return {}
    }
}

/**
 * Why sdb may not get in, in words for the log.
 * @param {string} host
 */
export const connectionHint = async(host) => {
    const {developerMode, developerIP} = await readTvInfo(host)
    if (developerMode === '0') {
        return 'Its developer mode is off'
    }
    if (developerMode === '1' && developerIP) {
        return `Its developer mode lets in only the computer ${developerIP} (Host PC IP)`
    }
    return 'Check that it is on, in the same network and in developer mode'
}
