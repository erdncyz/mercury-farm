import assert from 'node:assert/strict'
import test from 'node:test'
import {createHardwareButtons, supportsHardwareButtons} from '../lib/units/ios-device/plugins/wda/hardware-buttons.js'

function fakeService(events, {failPress = false} = {}) {
    let opened = 0
    const load = async() => ({
        Services: {
            startHidIndigoService: async serial => {
                const id = ++opened
                events.push(['open', serial, id])
                return {
                    sendButton: async({state}) => events.push(['connect', state, id]),
                    pressButton: async name => {
                        events.push(['press', name, id])
                        if (failPress) {
                            throw new Error('tunnel lost')
                        }
                    },
                    close: async() => events.push(['close', id])
                }
            }
        }
    })
    return load
}

test('one warmed HID session serves every press', async() => {
    const events = []
    const buttons = createHardwareButtons('udid', {load: fakeService(events), warmupMs: 0})
    buttons.warm()
    await buttons.press('home')
    await buttons.press('home')
    // The library connects with the first message: a key let go, not a press that would be lost.
    assert.deepEqual(events, [['open', 'udid', 1], ['connect', 'up', 1], ['press', 'home', 1], ['press', 'home', 1]])
    buttons.close()
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(events.at(-1), ['close', 1])
})

test('a failed press drops the session so the next press opens a new one', async() => {
    const events = []
    const buttons = createHardwareButtons('udid', {load: fakeService(events, {failPress: true}), warmupMs: 0})
    await assert.rejects(buttons.press('home'), /tunnel lost/)
    await assert.rejects(buttons.press('home'), /tunnel lost/)
    assert.deepEqual(events.filter(([kind]) => kind === 'open').map(([, , id]) => id), [1, 2])
})

test('only real devices on iOS 17 or later use hardware buttons', () => {
    assert.equal(supportsHardwareButtons({isSimulator: false, osVersion: '17.4'}), true)
    assert.equal(supportsHardwareButtons({isSimulator: false, osVersion: '26.7.3'}), true)
    assert.equal(supportsHardwareButtons({isSimulator: false, osVersion: '16.7'}), false)
    assert.equal(supportsHardwareButtons({isSimulator: true, osVersion: '18.0'}), false)
    assert.equal(supportsHardwareButtons({isSimulator: false, osVersion: null}), false)
})
