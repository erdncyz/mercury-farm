import syrup from '@devicefarmer/stf-syrup'
import logger from '../../util/logger.js'
import lifecycle from '../../util/lifecycle.js'
import logger$0 from '../base-device/support/logger.js'
import heartbeat from '../base-device/plugins/heartbeat.js'
import solo from '../base-device/plugins/solo.js'
import push from '../base-device/support/push.js'
import sub from '../base-device/support/sub.js'
import group from '../base-device/plugins/group.js'
import connect from './plugins/sdb/connect.js'
import sdb from './plugins/sdb/index.js'
import wireutil from '../../wire/util.js'
import wire from '../../wire/index.js'
import net from 'net'
import {setTimeout as delay} from 'node:timers/promises'
import router from '../base-device/support/router.js'
import identity from './plugins/identity.js'
import launcher from './plugins/launcher.js'
import install from './plugins/install.js'
import filesystem from './plugins/filesystem.js'
import {connectionHint} from './plugins/util/tv-info.js'
import {DeviceAbsentMessage, DeviceRegisteredMessage} from '../../wire/wire.js'

const REGISTER_TIMEOUT = 15_000

// One unanswered ping can be a busy TV; after two it is off.
const MISSED_PINGS = 2

// For the last message to leave before the process ends.
const GOODBYE_MS = 200

const log = logger.createLogger('tizen-device')
const isTcpPortOpen = (host, port, timeout = 2_000) => new Promise((resolve) => {
    const socket = net.createConnection({host, port, timeout}, () => {
        socket.end()
        resolve(true)
    })
    socket.on('error', () => resolve(false))
    socket.on('timeout', () => {
        socket.destroy()
        resolve(false)
    })
})


export default (async(options) => syrup.serial()
    .dependency(logger$0)
    .define(async(options) => {
        log.info('Preparing device')
        if (!await isTcpPortOpen(options.host, options.port)) {
            log.fatal('The TV does not answer on %s:%s. %s', options.host, options.port, await connectionHint(options.host))
            lifecycle.fatal()
        }

        return syrup.serial()
            .dependency(heartbeat)
            .dependency(solo)
            .dependency(push)
            .dependency(connect)
            .dependency(sub)
            .dependency(router)
            .dependency(sdb)
            .dependency(group)
            .dependency(identity)
            .dependency(launcher)
            .dependency(install)
            .dependency(filesystem)
            .define(async(options, heartbeat, solo, push, connect, sub, router, sdb, group, identity, launcher, install, filesystem) => {
                try {
                    connect()

                    try {
                        await sdb.connect('127.0.0.1', options.connectPort)
                    }
                    catch (/** @type {any} */ err) {
                        throw new Error(`${err.message}. ${await connectionHint(options.host)}`)
                    }

                    // No provider started this worker, so nobody else can tell the farm that the TV is gone.
                    const sayGoodbye = () => {
                        push.send([wireutil.global, wireutil.pack(DeviceAbsentMessage, {serial: options.serial})])
                        return delay(GOODBYE_MS)
                    }
                    lifecycle.observe(sayGoodbye)

                    // A TV that is switched off must leave the list: end here, whoever started this starts it again.
                    if (options.pingFrequency) {
                        let beats = 0
                        let missed = 0
                        heartbeat.on('beat', async() => {
                            if (++beats % options.pingFrequency) {
                                return
                            }
                            try {
                                await sdb.ping()
                                missed = 0
                            }
                            catch (/** @type {any} */ err) {
                                log.warn('The TV did not answer the ping: %s', err.message)
                                if (++missed === MISSED_PINGS) {
                                    await sayGoodbye()
                                    lifecycle.fatal('The TV is off or left the network')
                                }
                            }
                        })
                    }

                    await identity.collect()
                    launcher.start()

                    const registered = new Promise((resolve, reject) => {
                        const timer = setTimeout(
                            () => reject(new Error('Waiting device registration timeout')), REGISTER_TIMEOUT
                        )
                        router.on(DeviceRegisteredMessage, () => {
                            clearTimeout(timer)
                            resolve(true)
                        })
                    })

                    push.send([
                        wireutil.global,
                        wireutil.envelope(new wire.DeviceIntroductionMessage(
                            options.serial,
                            wireutil.toDeviceStatus('device'),
                            new wire.ProviderMessage(solo.channel, options.provider)
                        ))
                    ])

                    await registered

                    solo.poke(group)
                    filesystem()

                    if (process.send) {
                        process.send('ready')
                    }
                    log.info('Started')
                }
                catch (/** @type {any} */ err) {
                    log.fatal(err)
                    lifecycle.fatal()
                }
            })
            .consume(options)
    })
    .consume(options)
)
