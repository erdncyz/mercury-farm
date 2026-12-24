import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import {DeviceLogcatEntryMessage, LogcatStartMessage, LogcatStopMessage} from '../../../wire/wire.js'
import group from '../../base-device/plugins/group.js'
import push from '../../base-device/support/push.js'
import router from '../../base-device/support/router.js'
import {createAnswer} from '../support/messages.js'
import tv from './tv.js'

// Android's numbers, which the log on the page is made for.
const INFO = 4
const WARNING = 5
const ERROR = 6

export const priorityOf = line => {
    if (/\berror\b|crash|backtrace/i.test(line)) {
        return ERROR
    }
    return /\bwarning\b/i.test(line) ? WARNING : INFO
}

/** The output of the app under test. */
export default syrup.serial()
    .dependency(router)
    .dependency(push)
    .dependency(group)
    .dependency(tv)
    .define((options, router, push, group, {driver}) => {
        const log = logger.createLogger('tv-device:plugins:logs')
        const answer = createAnswer({serial: options.serial, push, log})

        /** @type {(() => void) | null} */
        let stop = null
        const end = () => {
            stop?.()
            stop = null
        }
        group.on('leave', end)

        router
            .on(LogcatStartMessage, channel => answer(channel, 'Opening the log', async() => {
                if (!('openLog' in driver)) {
                    throw new Error('LG TVs offer no log of their apps over the network')
                }
                const {group: owner} = /** @type {{group: string}} */ (await group.get())
                const show = (message, priority) => push.send([owner, wireutil.pack(DeviceLogcatEntryMessage, {
                    serial: options.serial, date: Date.now() / 1000, pid: 0, tid: 0, priority, tag: 'app', message
                })])
                end()
                stop = driver.openLog(line => {
                    const text = line.replaceAll('\t', '    ').replace(/\p{Cc}/gu, '')
                    if (text.trim()) {
                        show(text, priorityOf(text))
                    }
                }, error => {
                    stop = null
                    log.warn('The log ended: %s', error?.message || 'closed by the TV')
                    show('The Roku closed its log. It needs developer mode, and shows the log to one reader at a time.', WARNING)
                })
            }))
            .on(LogcatStopMessage, channel => answer(channel, 'Closing the log', end))
    })
