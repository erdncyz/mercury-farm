import {basename} from 'node:path'

// Parses one line of `idevicesyslog` output from a physical iPhone, e.g.
// "Dec 20 19:54:14.710092 corespeechd(AVFAudio)[6156] <Debug>: message".
const LINE = /^(\w{3}\s+\d{1,2}\s\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s(\S+?)(?:\(([^)]*)\))?\[(\d+)\]\s<(\w+)>:\s?(.*)$/

// Same scale as Android logcat priorities: 2 verbose ... 7 fatal.
const PRIORITIES = {
    Debug: 3,
    Info: 4,
    Default: 4,
    Notice: 4,
    Warning: 5,
    Error: 6,
    Fault: 7
}

/**
 * @param {string} line
 * @param {Date} [now] the year is missing from syslog stamps; take it from now
 * @returns {{date: number, pid: number, priority: number, tag: string, message: string} | null}
 */
export function parseIosSyslogLine(line, now = new Date()) {
    const match = LINE.exec(line)
    if (!match) {
        return null
    }
    const [, stamp, process, subsystem, pid, level, message] = match
    const [month, day, time] = stamp.split(/\s+/)
    let date = Date.parse(`${month} ${day} ${now.getFullYear()} ${time.slice(0, 12)}`)
    // A stamp from late December read in early January belongs to last year.
    if (date - now.getTime() > 24 * 60 * 60 * 1000) {
        date = Date.parse(`${month} ${day} ${now.getFullYear() - 1} ${time.slice(0, 12)}`)
    }
    return {
        date: Number.isNaN(date) ? now.getTime() / 1000 : date / 1000,
        pid: parseInt(pid, 10) || 0,
        priority: PRIORITIES[level] ?? 4,
        tag: subsystem ? `${process}(${subsystem})` : process,
        message
    }
}

/**
 * Parses one line of a simulator's own `log stream --style ndjson`.
 *
 * @param {string} line
 * @returns {{date: number, pid: number, priority: number, tag: string, message: string} | null} null for
 *     a line without a message, such as the start of an activity
 */
export function parseSimulatorLogLine(line) {
    const entry = line.startsWith('{') ? JSON.parse(line) : {}
    if (entry.eventType !== 'logEvent') {
        return null
    }
    const [process, sender] = [entry.processImagePath, entry.senderImagePath].map(path => basename(path || ''))
    // "2026-12-23 23:57:24.357539+0300" is not quite ISO 8601.
    const [, day, time, hours, minutes] = /^(\S+) ([\d:]+\.\d{3})\d*([+-]\d{2})(\d{2})$/.exec(entry.timestamp) || []
    return {
        date: (day ? Date.parse(`${day}T${time}${hours}:${minutes}`) : Date.now()) / 1000,
        pid: entry.processID || 0,
        priority: PRIORITIES[entry.messageType] ?? 4,
        tag: sender && sender !== process ? `${process}(${sender})` : process,
        message: entry.eventMessage ?? ''
    }
}
