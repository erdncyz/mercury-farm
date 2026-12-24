import {Adb} from '@u4/adbkit'

/** @param {bigint | number} value */
const uint32 = value => {
    const bytes = Buffer.alloc(4)
    bytes.writeUInt32LE(Number(value))
    return bytes
}

/** @param {bigint} value @param {number} length */
const littleEndian = (value, length) => Buffer.from(value.toString(16).padStart(length * 2, '0'), 'hex').reverse()

/**
 * The key of a computer, as its adbkey.pub holds it.
 *
 * @param {string} text
 * @returns {Promise<{fingerprint: string, comment: string, publicKey: string}>} the key without the computer's name
 */
export const readAdbKey = async text => {
    const {fingerprint, comment} = await Adb.util.parsePublicKey(text)
    const [publicKey] = text.split(/[\s\0]/, 1)
    return {fingerprint, comment, publicKey}
}

/**
 * The text of a key of which a connection gave only the numbers: the length in words, -1/n, n, R^2 mod n and e.
 *
 * @param {{n: {toString(radix: number): string, bitLength(): number}, e: {toString(): string}}} key
 */
export const writeAdbKey = ({n, e}) => {
    const modulus = BigInt(`0x${n.toString(16)}`)
    const length = Math.ceil(n.bitLength() / 32) * 4

    // An odd number is its own inverse in the last three bits. Each round doubles the correct ones.
    let inverse = modulus
    for (let bits = 3; bits < 32; bits *= 2) {
        inverse = BigInt.asUintN(32, inverse * (2n - modulus * inverse))
    }

    return Buffer.concat([
        uint32(length / 4),
        uint32(BigInt.asUintN(32, -inverse)),
        littleEndian(modulus, length),
        littleEndian((1n << BigInt(length * 16)) % modulus, length),
        uint32(Number(e.toString()))
    ]).toString('base64')
}

/**
 * What a device has to know about the keys of its user. It can check the first signature of `adb connect`
 * only with the key itself. With the fingerprint alone it has to ask for the key, and adb then reports
 * "failed to authenticate" for a device that opens a moment later.
 *
 * @param {{fingerprint: string, publicKey?: string}[] | null | undefined} adbKeys
 */
export const describeAdbKeys = adbKeys => ({
    keys: (adbKeys || []).map(({fingerprint}) => fingerprint),
    publicKeys: (adbKeys || []).flatMap(({publicKey}) => publicKey || [])
})
