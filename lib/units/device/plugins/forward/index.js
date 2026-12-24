import {setTimeout as sleep} from 'node:timers/promises'
import syrup from '@devicefarmer/stf-syrup'
import _ from 'lodash'
import {connect} from '../../../../util/connection.js'
import logger from '../../../../util/logger.js'
import wireutil from '../../../../wire/util.js'
import {ForwardCreateMessage, ForwardRemoveMessage, ForwardTestMessage, ReverseForwardsEvent} from '../../../../wire/wire.js'
import push from '../../../base-device/support/push.js'
import router from '../../../base-device/support/router.js'
import adb from '../../support/adb.js'
import group from '../group.js'
import ForwardManager from './util/manager.js'
import connectionTo from './util/target.js'

const TEST_TIMEOUT = 5000

/** Checks that something answers there. */
const test = async message => {
    const answer = connect(await connectionTo(message)).then(target => target.destroy())
    if (!await Promise.race([answer, sleep(TEST_TIMEOUT, null, {ref: false})])) {
        throw new Error('No answer')
    }
}

/** What the page is told when the device does not open the port. */
export const failure = err => {
    if (/EACCES|Permission denied/i.test(err.message)) {
        return 'fail_port_denied'
    }
    return /EADDRINUSE|already in use/i.test(err.message) ? 'fail_port_in_use' : 'fail_forward'
}

export default syrup.serial()
    .dependency(adb)
    .dependency(router)
    .dependency(push)
    .dependency(group)
    .define((options, adb, router, push, group) => {
        const log = logger.createLogger('device:plugins:forward')
        const manager = new ForwardManager(adb.getDevice(options.serial))

        const sendForwards = _.debounce(() => {
            push.send([
                wireutil.global,
                wireutil.pack(ReverseForwardsEvent, {serial: options.serial, forwards: manager.listAll()})
            ])
        }, 200)
        manager.on('add', sendForwards)
        manager.on('remove', sendForwards)

        const reply = async(channel, work, failed) => {
            const answer = wireutil.reply(options.serial)
            try {
                await work
                push.send([channel, answer.okay('success')])
            }
            catch (err) {
                push.send([channel, answer.fail(failed(err))])
            }
        }

        router
            .on(ForwardTestMessage, (channel, message) => reply(channel, test(message), () => 'fail_connect'))
            .on(ForwardCreateMessage, (channel, message) => {
                const {id, devicePort, targetHost, targetPort} = message
                log.info('Forwarding port %s of the device to %s:%s', devicePort, targetHost, targetPort)
                return reply(channel, manager.add(id, message), err => {
                    log.error('Port %s of the device could not be forwarded: %s', devicePort, err.message)
                    return failure(err)
                })
            })
            .on(ForwardRemoveMessage, (channel, message) => {
                log.info('Closing port forward "%s"', message.id)
                return reply(channel, manager.remove(message.id), () => 'fail')
            })

        group.on('leave', () => manager.removeAll())

        return manager
    })
