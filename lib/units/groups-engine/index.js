import devicesWatcher from './watchers/devices.js'
import lifecycle from '../../util/lifecycle.js'
import logger from '../../util/logger.js'
import db from '../../db/index.js'

export default (async function(options) {
    const log = logger.createLogger('groups-engine')

    const {
        push
        , pushdev
        , channelRouter
    } = await db.createZMQSockets(options.endpoints, log)

    // The watcher changes the device lists of groups. Without the sockets no page would hear of it.
    await db.connect({push, pushdev, channelRouter})

    devicesWatcher(push, pushdev, channelRouter)

    lifecycle.observe(() =>
        [push, pushdev].forEach((sock) => sock.close())
    )
    log.info('Groups engine started')
})
