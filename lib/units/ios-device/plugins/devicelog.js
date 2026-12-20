import syrup from '@devicefarmer/stf-syrup'
import wire from '../../../wire/index.js'
import wireutil from '../../../wire/util.js'
import {spawn} from 'child_process'
import Promise from 'bluebird'
import dbapi from '../../../db/api.js'
import logger from '../../../util/logger.js'
import push from '../../base-device/support/push.js'
import router from '../../base-device/support/router.js'
import split from 'split'
import sub from '../../base-device/support/sub.js'
import group from '../../base-device/plugins/group.js'
import nsyslogParser from 'nsyslog-parser'
import db from '../../../db/index.js'
import {LogcatStartMessage, LogcatStopMessage, GroupMessage} from '../../../wire/wire.js'
import {parseIosSyslogLine} from './util/syslog.js'

const IDB_PRIORITIES = {
    Fatal: 7,
    Error: 6,
    Warning: 5,
    Default: 4,
    Activity: 3,
    Notice: 2
}

// `idb log` lines from a simulator.
const parseIdbLine = line => {
    const parsed = nsyslogParser(line)
    const messagestr = parsed.message ?? ''
    return {
        date: Date.parse(parsed.ts) / 1000,
        pid: parseInt(parsed.pid || '0', 10) || 0,
        priority: IDB_PRIORITIES[messagestr.substring(1, messagestr.indexOf('>'))] ?? 1,
        tag: parsed.appName ?? '*',
        message: parsed.message || parsed.originalMessage
    }
}

export default syrup.serial()
    .dependency(push)
    .dependency(router)
    .dependency(sub)
    .dependency(group)
    .define(async function(options, push, router, sub, group) {
        const log = logger.createLogger('device:plugins:devicelog')

        await db.connect()

        class DeviceLogger {
            appOptions = {}
            channel = ''

            /** @type {import('child_process').ChildProcessWithoutNullStreams | null} */
            stream = null

            setChannel(channel) {
                this.channel = channel
            }

            async startLogging(channel) {
                this.killLoggingProcess()
                this.setChannel(channel)
                try {
                    const realGroup = await group.get()

                    // idb only reaches simulators; physical iPhones stream through
                    // libimobiledevice, which the iOS host setup already installs.
                    const physical = !options.isSimulator
                    const command = physical ? 'idevicesyslog' : 'idb'
                    const args = physical ? ['-u', options.serial, '--no-colors'] : ['log', '--udid', options.serial]
                    this.stream = spawn(command, args)

                    this.stream.on('error', error => {
                        log.error('Unable to start %s: %s', command, error.message)
                        this.killLoggingProcess()
                    })

                    this.stream.stdout.pipe(split(/\r*\n\x00*/)).on('data', line => {
                        if (!line) {
                            return
                        }
                        try {
                            const entry = physical ? parseIosSyslogLine(line) : parseIdbLine(line)
                            if (!entry) {
                                return
                            }
                            push.send([
                                realGroup.group,
                                wireutil.envelope(new wire.DeviceLogcatEntryMessage(
                                    options.serial
                                    , entry.date
                                    , entry.pid
                                    , 0
                                    , entry.priority
                                    , entry.tag
                                    , entry.message
                                ))
                            ])
                        }
                        catch (err) {
                            // noop
                        }
                    })

                    this.stream.stderr.on('data', data => {
                        const text = data.toString().trim()
                        // idevicesyslog reports "[connected]", "[disconnected]" and "Exiting..." on stderr.
                        if (text && !/^(\[(dis)?connected|Exiting\.\.\.$)/.test(text)) {
                            log.warn('%s: %s', command, text)
                        }
                    })

                    const stream = this.stream
                    stream.on('close', code => {
                        // Stopped on purpose (or replaced by a newer stream): nothing to report.
                        if (this.stream !== stream) {
                            return
                        }
                        log.warn('%s stopped unexpectedly (exit %s)', command, code)
                        this.killLoggingProcess()
                    })
                }
                catch (error) {
                    log.error('Error starting logging', error)
                }
            }

            killLoggingProcess() {
                const stream = this.stream
                if (stream) {
                    this.stream = null
                    this.channel = ''
                    stream.kill()
                }
            }
        }

        const deviceLogger = new DeviceLogger()

        group.on('leave', () => deviceLogger.killLoggingProcess())

        router
            .on(LogcatStartMessage, async function(channel, message) {
                const reply = wireutil.reply(options.serial)
                try {
                    await dbapi.loadDeviceBySerial(options.serial)
                    deviceLogger.startLogging(channel)
                    push.send([channel, reply.okay('success')])
                }
                catch (error) {
                    log.error('Error loading device', error)
                    deviceLogger.killLoggingProcess()
                }
            })
            .on(LogcatStopMessage, function(channel, data) {
                const reply = wireutil.reply(options.serial)
                deviceLogger.killLoggingProcess()
                push.send([channel, reply.okay('success')])
            })
            .on(GroupMessage, function(channel, data) {
                deviceLogger.channel = channel
            })

        return Promise.resolve()
    })
