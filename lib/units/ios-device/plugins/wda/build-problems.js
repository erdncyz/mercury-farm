// Until somebody has done something about it, the next attempt ends the same way.
const PERSON_NEEDED_MS = 60000
// The rest may pass, for instance while Xcode prepares a phone that it sees for the first time.
const MAY_PASS_MS = 15000

// What xcodebuild writes, and what the page calls it (ui/src/constants/device-problems.ts).
const PROBLEMS = [
    {
        problem: 'unregistered',
        pattern: /isn.t registered in your developer account|doesn.t include the currently selected device/,
        text: 'This device is not registered with the Apple developer team that signs WebDriverAgent. ' +
            'Register it with the team and try again'
    },
    {
        problem: 'developerMode',
        pattern: /Developer Mode disabled/i,
        text: 'Developer Mode is off. Turn it on in the settings of the device and try again'
    },
    {
        problem: 'signing',
        pattern: /requires a development team|No Accounts?\b|No profiles for|No signing certificate/,
        text: 'Xcode cannot sign WebDriverAgent. Sign in to Xcode on the Mac, save your team with ' +
            '"mercury wda-signing" and try again'
    }
]

// The build is fine, but the device does not open it.
const START_PROBLEMS = [
    {
        problem: 'locked',
        pattern: /could not be, unlocked|because the device is locked|needs to be unlocked to continue|Unlock .+ to Continue/i,
        text: 'The device is locked. Unlock it and try again',
        retryAfterMs: MAY_PASS_MS
    },
    {
        problem: 'untrusted',
        pattern: /not been explicitly trusted by the user/,
        text: 'The device does not trust the developer of WebDriverAgent. Trust it on the device under ' +
            'Settings > General > VPN & Device Management and try again',
        retryAfterMs: PERSON_NEEDED_MS
    }
]

/**
 * Finds out why xcodebuild could not build WebDriverAgent for a device.
 *
 * @param {string} output the lines of xcodebuild that report errors
 * @returns {Error & {problem: string, retryAfterMs: number, forUser: boolean}}
 */
export const buildFailure = output => {
    const known = PROBLEMS.find(({pattern}) => pattern.test(output))
    const text = known?.text || 'WebDriverAgent could not be built. The log of the iOS provider says why'
    return Object.assign(new Error(text), {
        problem: known?.problem || 'build',
        retryAfterMs: known ? PERSON_NEEDED_MS : MAY_PASS_MS,
        forUser: true
    })
}

/**
 * Finds out why WebDriverAgent did not start on a device.
 *
 * @param {string} output what xcodebuild wrote last
 * @param {number | string | null} status how xcodebuild ended
 * @returns {Error & {problem: string, retryAfterMs: number, forUser: boolean}}
 */
export const startFailure = (output, status) => {
    const known = START_PROBLEMS.find(({pattern}) => pattern.test(output))
    const text = known?.text || `WebDriverAgent exited before its server started (xcodebuild ${status})`
    return Object.assign(new Error(text), {
        problem: known?.problem || 'start',
        retryAfterMs: known?.retryAfterMs || MAY_PASS_MS,
        forUser: Boolean(known)
    })
}
