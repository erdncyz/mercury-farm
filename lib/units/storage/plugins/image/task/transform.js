import {buffer} from 'stream/consumers'

// Shrinks the picture until it just covers the crop size, then cuts off the rest.
export default (async function(stream, {crop, gravity}) {
    const input = await buffer(stream)
    // Every Mercury process imports this file, so sharp is loaded only when it is needed.
    const {default: sharp} = await import('sharp')
    // Some cameras write JPEGs that every viewer opens but that cause a warning.
    return sharp(input, {autoOrient: true, failOn: 'error'})
        .resize(crop.width || null, crop.height || null, {
            position: gravity,
            withoutEnlargement: true
        })
        .toBuffer({resolveWithObject: true})
})
