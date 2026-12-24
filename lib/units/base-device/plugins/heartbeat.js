import syrup from '@devicefarmer/stf-syrup'
import lifecycle from '../../../util/lifecycle.js'
import logger from '../../../util/logger.js'
import wire from '../../../wire/index.js'
import {DeleteDevice} from '../../../wire/wire.js'
import wireutil from '../../../wire/util.js'
import push from '../support/push.js'
import router from '../support/router.js'
import EventEmitter from 'events'
export default syrup.serial()
    .dependency(push)
    .dependency(router)
    .define((options, push, router) => {
        const log = logger.createLogger('base-device:plugins:heartbeat')
        const emitter = new EventEmitter()
        let timer
        const beat = () => {
            timer = setTimeout(() => {
                beat()
                push.send([
                    wireutil.global,
                    wireutil.envelope(new wire.DeviceHeartbeatMessage(options.serial))
                ])
                emitter.emit('beat')
            }, options.heartbeatInterval)
        }
        beat()
        lifecycle.observe(() => clearTimeout(timer))

        // Mercury forgets a device it has not heard of for long. Only a new worker is introduced to it.
        router.on(DeleteDevice, (channel, {serial}) => {
            if (serial === options.serial) {
                log.fatal('Mercury no longer knows this device. Starting again')
                lifecycle.fatal()
            }
        })
        return emitter
    })
