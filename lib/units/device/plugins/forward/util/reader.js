import {Transform} from 'node:stream'

const HEADER_SIZE = 4

/** Takes the data out of the blocks that vendor/MercuryForward sends. An empty block is the end. */
export default class BlockReader extends Transform {
    #header = Buffer.alloc(HEADER_SIZE)
    #headerSize = 0
    #left = 0
    #ended = false

    _transform(chunk, encoding, done) {
        let rest = chunk
        while (rest.length && !this.#ended) {
            if (this.#left) {
                const data = rest.subarray(0, this.#left)
                this.push(data)
                this.#left -= data.length
                rest = rest.subarray(data.length)
                continue
            }

            // The header can come in pieces.
            const copied = rest.copy(this.#header, this.#headerSize)
            this.#headerSize += copied
            rest = rest.subarray(copied)
            if (this.#headerSize === HEADER_SIZE) {
                this.#headerSize = 0
                this.#left = this.#header.readUInt32BE()
                if (!this.#left) {
                    this.#ended = true
                    this.push(null)
                }
            }
        }
        done()
    }

    _flush(done) {
        done(this.#ended ? null : new Error('The connection broke'))
    }
}
