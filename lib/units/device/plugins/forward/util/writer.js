import {Transform} from 'node:stream'

const HEADER_SIZE = 4

/** Puts data into the blocks that vendor/MercuryForward reads. An empty block is the end. */
export default class BlockWriter extends Transform {
    _transform(chunk, encoding, done) {
        const header = Buffer.alloc(HEADER_SIZE)
        header.writeUInt32BE(chunk.length)
        this.push(header)
        done(null, chunk)
    }

    _flush(done) {
        done(null, Buffer.alloc(HEADER_SIZE))
    }
}
