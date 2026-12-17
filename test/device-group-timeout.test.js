import test from 'node:test'
import assert from 'node:assert/strict'
import groupPlugin from '../lib/units/base-device/plugins/group.js'
import ChannelManager from '../lib/wire/channelmanager.js'
import {WireRouter} from '../lib/wire/router.js'
import {NoGroupError} from '../lib/util/grouputil.js'

test('a delayed timeout only releases the matching device reservation once', async(t) => {
    const channels = new ChannelManager()
    t.after(() => channels.unregister('current'))
    const group = await groupPlugin.invoke({serial: 'TEST'}, {channel: 'solo'},
        new WireRouter(), {send() {}}, {subscribe() {}, unsubscribe() {}}, channels)
    let releases = 0
    group.on('leave', () => releases++)
    const owner = {email: 'test@example.com', name: 'test', group: 'current'}
    await group.join(owner, 60000, 'manual', [])
    channels.emit('timeout', 'previous')
    assert.equal(await group.get(), owner)
    channels.unregister('current')
    channels.emit('timeout', 'current')
    await assert.rejects(group.get(), NoGroupError)
    channels.emit('timeout', 'current')
    assert.equal(releases, 1)
})
