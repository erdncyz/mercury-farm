const PNG_SIZE = 16

/**
 * A device takes the picture of its screen the way its panel is built in. This turns the picture of
 * an app in landscape the way the app is read.
 *
 * @param {Buffer} png
 * @param {number} [rotation] of the screen, in degrees
 * @returns {Promise<Buffer>}
 */
export async function upright(png, rotation = 0) {
    const isPortrait = png.length > PNG_SIZE + 8 && png.readUInt32BE(PNG_SIZE) < png.readUInt32BE(PNG_SIZE + 4)
    if (!isPortrait || rotation % 180 === 0) {
        return png
    }
    // Loaded only for this: every worker imports this file.
    const {default: sharp} = await import('sharp')
    return sharp(png).rotate(360 - rotation).png().toBuffer()
}
