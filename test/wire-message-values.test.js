import assert from 'node:assert/strict'
import test from 'node:test'
import {Any} from '../lib/wire/google/protobuf/any.js'
import wire from '../lib/wire/index.js'
import wireutil from '../lib/wire/util.js'
import {AirplaneSetMessage, Envelope, ForwardCreateMessage, GroupMessage} from '../lib/wire/wire.js'

/** What the other side reads. */
const received = (message, type) => Any.unpack(Envelope.fromBinary(wireutil.envelope(message)).message, type)

test('a message takes its values in their order or by their names', () => {
    const forward = {id: '8080', devicePort: 8080, targetHost: '192.168.1.20', targetPort: 3000}

    assert.deepEqual({...received(new wire.ForwardCreateMessage(...Object.values(forward)), ForwardCreateMessage)}, forward)
    assert.deepEqual({...received(new wire.ForwardCreateMessage(forward), ForwardCreateMessage)}, forward)
    for (const enabled of [true, false]) {
        assert.equal(received(new wire.AirplaneSetMessage(enabled), AirplaneSetMessage).enabled, enabled)
        assert.equal(received(new wire.AirplaneSetMessage({enabled}), AirplaneSetMessage).enabled, enabled)
    }
})

test('a message inside a message is a value, not a set of names', () => {
    const {owner, keys} = received(new wire.GroupMessage(
        new wire.OwnerMessage('user@example.com', 'User', 'group'), null, [], null, ['key']
    ), GroupMessage)

    assert.deepEqual({...owner}, {email: 'user@example.com', name: 'User', group: 'group'})
    assert.deepEqual(keys, ['key'])
})
