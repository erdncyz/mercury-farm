/**
 * Quotes one argument for a POSIX shell (the Android `adb shell` included), so
 * the value reaches the command as a single literal word.
 * @param {unknown} value
 * @returns {string}
 */
export function quoteShellArg(value) {
    return "'" + String(value).replace(/'/g, "'\\''") + "'"
}
