import {partitionAnnexBParameterSets} from '../screen/h264-capture.js'

const SEQUENCE_PARAMETER_SET = 7
// Profiles whose parameter set also says how colours are stored.
const HIGH_PROFILES = new Set([44, 83, 86, 100, 110, 118, 122, 128, 134, 135, 138, 139, 244])

/** Reads numbers of any number of bits, as the headers of an H.264 stream hold them. Past the end all bits are 0. */
function createBitReader(data) {
    let position = 0
    const bits = count => {
        let value = 0
        for (; count > 0; count--, position++) {
            value = value * 2 + (data[position >> 3] >> 7 - (position & 7) & 1)
        }
        return value
    }
    // An Exp-Golomb number starts with as many zeros as it has digits after its first one.
    const number = () => {
        let zeros = 0
        while (position < data.length * 8 && !bits(1)) {
            zeros++
        }
        return 2 ** zeros - 1 + bits(zeros)
    }
    return {bits, number, isCut: () => position > data.length * 8}
}

/**
 * Whether a video is wider than high.
 *
 * @param {Buffer} data one or more NAL units with a sequence parameter set among them
 * @returns {boolean | null} null when the data does not say
 */
export function isLandscapeVideo(data) {
    const {config} = partitionAnnexBParameterSets(data)
    const start = config.indexOf(Buffer.from([0, 0, 1]))
    if (start < 0 || (config[start + 3] & 0x1f) !== SEQUENCE_PARAMETER_SET) {
        return null
    }
    // Inside a NAL unit a 3 follows two zeros that are not the start of the next one.
    const bytes = [...config.subarray(start + 4)]
    const {bits, number, isCut} = createBitReader(bytes.filter((byte, index) =>
        !(byte === 3 && bytes[index - 1] === 0 && bytes[index - 2] === 0)))
    const profile = bits(8)
    bits(16) // constraints and level
    number() // id
    if (HIGH_PROFILES.has(profile)) {
        if (number() === 3) {
            bits(1) // separate colour planes
        }
        number() // bit depth of the brightness
        number() // and of the colours
        bits(1) // lossless
        if (bits(1)) {
            return null // Scaling lists, which Apple's encoder does not write.
        }
    }
    number() // frame numbers
    const order = number()
    if (order === 0) {
        number()
    }
    else if (order === 1) {
        bits(1)
        number()
        number()
        for (let count = number(); count > 0; count--) {
            number()
        }
    }
    number() // reference frames
    bits(1) // gaps
    const width = number() + 1
    const height = (number() + 1) * (bits(1) ? 1 : 2)
    return isCut() ? null : width > height
}
