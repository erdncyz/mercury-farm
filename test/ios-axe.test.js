import assert from 'node:assert/strict'
import test from 'node:test'
import {parseDisplays, rawFrameParser} from '../lib/units/ios-device/plugins/util/axe.js'

test('reads the active screen of the iPhone Duo from axe displays', () => {
    const json = JSON.stringify({data: {result: {
        activeScreen: {width: 713, height: 501, rotation: 90, role: 'inner'},
        hinge: {degrees: 180, posture: 'open'}
    }}})
    assert.deepEqual(parseDisplays(json), {width: 713, height: 501, rotation: 90, role: 'inner', posture: 'open'})
    assert.throws(() => parseDisplays('{"data":{"result":{}}}'), /no active screen/)
})

test('splits the raw AXe stream into JPEG frames across chunk boundaries', () => {
    const frame = (...bytes) => {
        const header = Buffer.alloc(4)
        header.writeUInt32BE(bytes.length)
        return Buffer.concat([header, Buffer.from(bytes)])
    }
    const frames = []
    const push = rawFrameParser(data => frames.push([...data]))
    const stream = Buffer.concat([frame(1, 2, 3), frame(4)])
    push(stream.subarray(0, 5))
    push(stream.subarray(5, 9))
    push(stream.subarray(9))
    assert.deepEqual(frames, [[1, 2, 3], [4]])
    assert.throws(() => push(Buffer.alloc(4)), /Invalid AXe frame length 0/)
})
