/* eslint-disable ascii/no-non-ascii -- these are the characters on the keys */

// The input service of iOS and tvOS takes keys instead of text. The device reads a key by
// the layout of its own keyboard language, so typing a character means pressing the key
// that carries it there. All of this was measured on tvOS 27.3, key by key; the Turkish
// keys gave the same on an iPhone with iOS 27.3.

const SHIFT = 0xE1
const OPTION = 0xE2

// HID usages in the order of the strings below: letters, digits, punctuation and the extra
// key of European keyboards. A space in a string is a key that types no character by itself.
const KEYS = [
    ...Array.from({length: 26}, (_, i) => 4 + i),
    ...Array.from({length: 10}, (_, i) => 30 + i),
    45, 46, 47, 48, 49, 51, 52, 53, 54, 55, 56, 100
]
const COMMON = {'\b': 42, '\t': 43, '\n': 40, ' ': 44}

const GRAVE = '\u0300'
const ACUTE = '\u0301'
const CIRCUMFLEX = '\u0302'
const TILDE = '\u0303'
const DIAERESIS = '\u0308'

const LAYOUTS = {
    us: {
        layers: [
            {modifiers: [], chars: 'abcdefghijklmnopqrstuvwxyz1234567890-=[]\\;\'`,./§'},
            {modifiers: [SHIFT], chars: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ!@#$%^&*()_+{}|:"~<>?±'},
            {modifiers: [OPTION], chars: 'å∫ç∂ ƒ©˙ ∆˚¬µ øπœ®ß† √∑≈¥Ω¡™£¢∞§¶•ªº–≠“‘«…æ ≤≥÷§'},
            {modifiers: [SHIFT, OPTION], chars: 'ÅıÇÎ´Ï˝ÓˆÔ ÒÂ˜Ø∏Œ‰Íˇ¨◊„˛Á¸⁄€‹›ﬁﬂ‡°·‚—±”’»ÚÆ`¯˘¿±'}
        ],
        accents: {
            [GRAVE]: {usage: 53, modifiers: [OPTION]},
            [ACUTE]: {usage: 8, modifiers: [OPTION]},
            [CIRCUMFLEX]: {usage: 12, modifiers: [OPTION]},
            [TILDE]: {usage: 17, modifiers: [OPTION]},
            [DIAERESIS]: {usage: 24, modifiers: [OPTION]}
        }
    },
    tr: {
        layers: [
            {modifiers: [], chars: 'abcdefghıjklmnopqrstuvwxyz1234567890*-ğü,şi<öç."'},
            {modifiers: [SHIFT], chars: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ!\' +%&/()=?_ĞÜ;Şİ>ÖÇ:é'},
            {modifiers: [OPTION], chars: 'æ∫ç∂€ƒğ^i∆¨¬µ~öπ@®ß₺ü√∑≈¥Ω>£#$½§{[]}\\|    æ|≤≥÷<'},
            {modifiers: [SHIFT, OPTION], chars: 'ÆßÇÎ‰ÏĞÓİÔ Ò˜ˆÖ∏ŒÂŞÊÜ◊„ÙÁÛ·€©‚˚˙‡°Øø—±”’»ÚÆŸ¯˘¿ '}
        ],
        accents: {
            [GRAVE]: {usage: 49, modifiers: [OPTION]},
            [ACUTE]: {usage: 51, modifiers: [OPTION]},
            [CIRCUMFLEX]: {usage: 32, modifiers: [SHIFT]},
            [TILDE]: {usage: 48, modifiers: [OPTION]},
            [DIAERESIS]: {usage: 47, modifiers: [OPTION]}
        }
    }
}

// An accent key changes only these letters; before any other it types the accent alone.
const ACCENTED = {[GRAVE]: 'aeiou', [ACUTE]: 'aeiou', [CIRCUMFLEX]: 'aeiou', [TILDE]: 'ano', [DIAERESIS]: 'aeiouy'}
const ACCENT_ALONE = {'`': GRAVE, '´': ACUTE, '^': CIRCUMFLEX, '~': TILDE, '¨': DIAERESIS}

const tables = Object.fromEntries(Object.entries(LAYOUTS).map(([name, {layers}]) => {
    const table = new Map([['\u00a0', {usage: COMMON[' '], modifiers: [OPTION]}]])
    for (const [char, usage] of Object.entries(COMMON)) {
        table.set(char, {usage, modifiers: []})
    }
    for (const {modifiers, chars} of layers) {
        [...chars].forEach((char, index) => {
            if (!table.has(char)) {
                table.set(char, {usage: KEYS[index], modifiers})
            }
        })
    }
    return [name, table]
}))

function strokesFor(char, table, accents) {
    const stroke = table.get(char)
    if (stroke) {
        return [stroke]
    }
    if (Object.hasOwn(ACCENT_ALONE, char)) {
        return [accents[ACCENT_ALONE[char]], table.get(' ')]
    }
    const [letter, accent, ...more] = char.normalize('NFD')
    const known = !more.length && ACCENTED[accent]?.includes(letter.toLowerCase())
    return known ? [accents[accent], table.get(letter)] : null
}

/** The layouts Mercury can type with. */
export const LAYOUT_NAMES = Object.keys(LAYOUTS)

/**
 * The first keyboard in the settings of an iPhone, iPad or Apple TV, such as `tr_TR@sw=Turkish-Q;hw=Automatic`.
 * One on which nobody has changed the keyboards does not name any. It types with that of its language, such as `tr-TR`.
 *
 * @param {any} lockdown a lockdown connection of the library, which this closes
 * @returns {Promise<string>} empty when the device does not say
 */
export async function readKeyboard(lockdown) {
    const read = key => lockdown.getValue(key, 'com.apple.international', 5000)
    try {
        const keyboard = await read('Keyboard').catch(error => {
            if (!/MissingValue/.test(error?.message)) {
                throw error
            }
        })
        return String(keyboard || await read('Language') || '')
    }
    finally {
        lockdown.close()
    }
}

/**
 * The layout for a keyboard of the device's settings, such as `tr_TR` or `en_US@sw=QWERTY;hw=Automatic`.
 *
 * @param {string} keyboard
 * @returns {string | null} null when Mercury has no table for that language
 */
export function layoutOf(keyboard) {
    const language = /^[a-z]+/i.exec(keyboard)?.[0].toLowerCase()
    return {en: 'us', tr: 'tr'}[language] || null
}

function findKeys(text, layout) {
    const table = tables[layout]
    const {accents} = LAYOUTS[layout]
    const missing = new Set()
    const strokes = [...text.replace(/\r\n?/g, '\n').normalize('NFC')].flatMap(char => {
        const found = strokesFor(char, table, accents)
        if (!found) {
            missing.add(char)
        }
        return found || []
    })
    return {strokes, missing}
}

/**
 * Whether the keys of a layout carry every character of a text.
 *
 * @param {string} text
 * @param {string} layout
 */
export function canType(text, layout) {
    return !findKeys(text, layout).missing.size
}

/**
 * The keys that type a text, each with the modifiers held around it.
 *
 * @param {string} text
 * @param {string} layout
 * @returns {{usage: number, modifiers: number[]}[]}
 */
export function keystrokes(text, layout) {
    const {strokes, missing} = findKeys(text, layout)
    // Half a password is worse than none, so nothing is typed.
    if (missing.size) {
        throw new Error(`The ${layout.toUpperCase()} keyboard of this Apple TV cannot type: ${[...missing].join(' ')}`)
    }
    return strokes
}
