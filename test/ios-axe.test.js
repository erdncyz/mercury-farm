import assert from 'node:assert/strict'
import test from 'node:test'
import {AxeClient, degreesToAxeRotation, parseDisplays, rawFrameParser} from '../lib/units/ios-device/plugins/util/axe.js'

test('reads the active screen of the iPhone Duo from axe displays', () => {
    const json = JSON.stringify({data: {result: {
        activeScreen: {width: 713, height: 501, rotation: 90, role: 'inner'},
        hinge: {degrees: 180, posture: 'open'}
    }}})
    assert.deepEqual(parseDisplays(json), {width: 713, height: 501, rotation: 90, role: 'inner', posture: 'open'})
    assert.throws(() => parseDisplays('{"data":{"result":{}}}'), /no active screen/)
})

test('turns the iPhone Duo a quarter at a time to the rotation Mercury asked for', async() => {
    const client = new AxeClient('axe', 'duo')
    const turns = []
    let rotation = 0
    let skipUpsideDown = false
    client.run = async args => {
        if (args[0] === 'rotate') {
            turns.push(args[1])
            rotation = (rotation + (args[1] === 'right' ? 90 : 270)) % 360
            if (skipUpsideDown && rotation === 180) {
                rotation = (rotation + (args[1] === 'right' ? 90 : 270)) % 360
            }
            return ''
        }
        return JSON.stringify({data: {result: {activeScreen: {width: 1, height: 1, rotation, role: 'inner'}}}})
    }

    // Mercury's landscape (90, WDA LANDSCAPE) is AXe's 270: one turn left
    assert.equal((await client.rotateTo(degreesToAxeRotation(90))).rotation, 270)
    assert.deepEqual(turns, ['left'])
    assert.equal((await client.rotateTo(degreesToAxeRotation(0))).rotation, 0)
    assert.deepEqual(turns, ['left', 'right'])
    assert.equal((await client.rotateTo(180)).rotation, 180)
    assert.deepEqual(turns, ['left', 'right', 'right', 'right'])

    // An app without upside down skips it; the turns stop after two steps
    rotation = 90
    skipUpsideDown = true
    turns.length = 0
    assert.equal((await client.rotateTo(180)).rotation, 90)
    assert.deepEqual(turns, ['right', 'left'])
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
