import test from 'node:test'
import assert from 'node:assert/strict'
import {parseIosSyslogLine} from '../lib/units/ios-device/plugins/util/syslog.js'

const now = new Date(2026, 11, 20, 20, 0, 0)

test('parses an idevicesyslog line with a subsystem', () => {
    const entry = parseIosSyslogLine(
        'Dec 20 19:54:14.710092 corespeechd(AVFAudio)[6156] <Debug>: timestamp received',
        now
    )
    assert.equal(entry.tag, 'corespeechd(AVFAudio)')
    assert.equal(entry.pid, 6156)
    assert.equal(entry.priority, 3)
    assert.equal(entry.message, 'timestamp received')
    assert.equal(entry.date, new Date(2026, 11, 20, 19, 54, 14, 710).getTime() / 1000)
})

test('maps syslog levels to logcat priorities', () => {
    const level = name => parseIosSyslogLine(`Dec 20 19:54:14 SpringBoard[55] <${name}>: x`, now).priority
    assert.equal(level('Notice'), 4)
    assert.equal(level('Error'), 6)
    assert.equal(level('Fault'), 7)
    assert.equal(parseIosSyslogLine('Dec 20 19:54:14 SpringBoard[55] <Notice>: x', now).tag, 'SpringBoard')
})

test('puts a late December stamp read in January into last year', () => {
    const entry = parseIosSyslogLine('Dec 31 23:59:59 kernel[0] <Notice>: bye', new Date(2027, 0, 1, 0, 0, 5))
    assert.equal(new Date(entry.date * 1000).getFullYear(), 2026)
})

test('ignores lines that are not log entries', () => {
    assert.equal(parseIosSyslogLine('[connected:00008150-0005059C3CE3C01C]', now), null)
    assert.equal(parseIosSyslogLine('', now), null)
})
