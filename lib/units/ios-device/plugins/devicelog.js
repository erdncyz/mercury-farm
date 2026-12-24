import {spawn} from 'node:child_process'
import {once} from 'node:events'
import syrup from '@devicefarmer/stf-syrup'
import split from 'split'
import logger from '../../../util/logger.js'
import wire from '../../../wire/index.js'
import wireutil from '../../../wire/util.js'
import {LogcatStartMessage, LogcatStopMessage} from '../../../wire/wire.js'
import group from '../../base-device/plugins/group.js'
import push from '../../base-device/support/push.js'
import router from '../../base-device/support/router.js'
import sub from '../../base-device/support/sub.js'
import {parseIosSyslogLine, parseSimulatorLogLine} from './util/syslog.js'

// libimobiledevice, which the iOS host setup installs, reads the log of an iPhone over the cable.
const PHONE = {
    command: 'idevicesyslog',
    args: serial => ['-u', serial, '--no-colors'],
    parse: line => parseIosSyslogLine(line),
    isNoise: text => /^(\[(dis)?connected|Exiting\.\.\.$)/.test(text)
}
// A simulator has the same log command as a Mac.
const SIMULATOR = {
    command: 'xcrun',
    args: serial => ['simctl', 'spawn', serial, 'log', 'stream', '--style', 'ndjson', '--level', 'debug'],
    parse: parseSimulatorLogLine,
    isNoise: text => /^(getpwuid_r|Child process terminated with signal)/.test(text)
}

export default syrup.serial()
    .dependency(push)
    .dependency(router)
    .dependency(sub)
    .dependency(group)
    .define((options, push, router, sub, group) => {
        const log = logger.createLogger('device:plugins:devicelog')
        const {command, args, parse, isNoise} = options.isSimulator ? SIMULATOR : PHONE

        /** @type {import('node:child_process').ChildProcess | null} */
        let stream = null

        const stop = () => {
            const running = stream
            stream = null
            running?.kill()
        }

        /** Resolves once the lines of the device are on their way to its user. */
        const start = async() => {
            stop()
            const channel = (await group.get())?.group
            const started = stream = spawn(command, args(options.serial), {stdio: ['ignore', 'pipe', 'pipe']})

            started.stdout.pipe(split(/\r*\n\x00*/)).on('data', line => {
                let entry = null
                try {
                    entry = line && parse(line)
                }
                catch {
                    // Half a line, such as the last one of a log that ends.
                }
                if (entry) {
                    push.send([channel, wireutil.envelope(new wire.DeviceLogcatEntryMessage(
                        options.serial, entry.date, entry.pid, 0, entry.priority, entry.tag, entry.message
                    ))])
                }
            })
            started.stderr.on('data', data => {
                const text = data.toString().trim()
                if (text && !isNoise(text)) {
                    log.warn('%s: %s', command, text)
                }
            })
            started.on('close', code => {
                // Stopped on purpose (or replaced by a newer stream): nothing to report.
                if (stream === started) {
                    log.warn('%s stopped unexpectedly (exit %s)', command, code)
                    stream = null
                }
            })
            // The one that matters, a program that does not start, is reported below.
            started.on('error', () => {})

            await once(started, 'spawn').catch(error => {
                if (stream === started) {
                    stream = null
                }
                throw error.code === 'ENOENT' ? new Error(`${command} is not installed on the provider`) : error
            })
        }

        group.on('leave', stop)

        router
            .on(LogcatStartMessage, async channel => {
                const reply = wireutil.reply(options.serial)
                if (options.tv && !options.isSimulator) {
                    // idevicesyslog reads the log through usbmuxd, which has no Apple TV.
                    push.send([channel, reply.fail('Apple TV has no log stream over the network')])
                    return
                }
                try {
                    await start()
                    push.send([channel, reply.okay('success')])
                }
                catch (/** @type {any} */ error) {
                    log.error('Unable to read the log of the device: %s', error)
                    push.send([channel, reply.fail(error.message)])
                }
            })
            .on(LogcatStopMessage, channel => {
                stop()
                push.send([channel, wireutil.reply(options.serial).okay('success')])
            })
    })
