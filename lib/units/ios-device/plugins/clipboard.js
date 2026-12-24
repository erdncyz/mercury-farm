import syrup from '@devicefarmer/stf-syrup'
import wireutil from '../../../wire/util.js'
import router from '../../base-device/support/router.js'
import push from '../../base-device/support/push.js'
import Logger from '../../../util/logger.js'
import {CopyMessage, PasteMessage} from '../../../wire/wire.js'
const log = Logger.createLogger('ios-device:clipboard')
export default syrup.serial()
    .dependency(router)
    .dependency(push)
    .define(function(options, router, push) {
        const readClipboard = () => options.wdaClipboard ? options.wdaClipboard.get() :
            options.control.enqueue(() => options.control.clipboard())
        const writeClipboard = text => options.wdaClipboard ? options.wdaClipboard.set(text) :
            options.control.enqueue(() => options.control.clipboard(text))
        router.on(CopyMessage, function(channel) {
            const reply = wireutil.reply(options.serial)
            readClipboard()
                .then(clipboard => {
                    push.send([
                        channel,
                        reply.okay(clipboard)
                    ])
                })
                .catch((err) => {
                    log.error('Error on getting clipboard: %s', err)
                    push.send([
                        channel,
                        reply.fail(err.message || String(err))
                    ])
                })
        })
        router.on(PasteMessage, function(channel, message) {
            const reply = wireutil.reply(options.serial)
            writeClipboard(message.text)
                .then(() => {
                    push.send([
                        channel,
                        reply.okay()
                    ])
                })
                .catch((err) => {
                    log.error('Error on setting clipboard: %s', err)
                    push.send([
                        channel,
                        reply.fail(err.message || String(err))
                    ])
                })
        })
    })
