import crypto from 'crypto'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wire from '../../../wire/index.js'
import wireutil from '../../../wire/util.js'
import Promise from 'bluebird'
import lifecycle from '../../../util/lifecycle.js'
import sub from '../support/sub.js'
import push from '../support/push.js'
export default syrup.serial()
    .dependency(sub)
    .dependency(push)
    .define((options, sub, push) => {
        const log = logger.createLogger('base-device:plugins:solo')
        // The channel should keep the same value between restarts, so that
        // having the client side up to date all the time is not horribly painful.
        const makeChannelId = () => {
            const hash = crypto.createHash('sha1')
            hash.update(options.serial)
            return hash.digest('base64')
        }
        const channel = makeChannelId()
        log.info('Subscribing to permanent channel "%s"', channel)
        sub.subscribe(channel)
        return {
            channel: channel,
            // The ready message clears the owner in the database and in open browsers.
            // After a restart the user can be back before it goes out, so a worker that
            // passes its group holds the message until that user leaves.
            // The ready message also makes the server ask for the screen size again;
            // onHeld is where the worker reports it for a page opened before it was known.
            poke: (group, onHeld) => {
                const announce = () => {
                    push.send([
                        wireutil.global,
                        wireutil.envelope(new wire.DeviceReadyMessage(options.serial, channel))
                    ])
                }
                Promise.delay(5 * 1000)
                    .then(() => {
                        if (!group?.currentGroup) {
                            announce()
                            return
                        }
                        onHeld?.()
                        // Leaving because this worker ends must not mark the device ready.
                        group.once('leave', () => {
                            if (!lifecycle.ending) {
                                announce()
                            }
                        })
                    })
            }
        }
    })
