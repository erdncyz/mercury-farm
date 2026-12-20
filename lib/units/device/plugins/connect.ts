import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import {JoinGroupByAdbFingerprintMessage} from '../../../wire/wire.js'
import wireutil from '../../../wire/util.js'
import lifecycle from '../../../util/lifecycle.js'
import adb from '../support/adb.js'
import connector, {DEVICE_TYPE} from '../../base-device/support/connector.js'
import push from '../../base-device/support/push.js'
import router from '../../base-device/support/router.js'
import group from './group.js'
import solo from './solo.js'
import urlformat from '../../base-device/support/urlformat.js'
import identity from './util/identity.js'
import data from './util/data.js'
import type TcpUsbServer from '@u4/adbkit/dist/adb/tcpusb/server.d.ts'
import {AdbKeysUpdatedMessage} from '../../../wire/wire.js'

interface Key {
    fingerprint: string
    comment: string
}

// The Mercury Mac's own Appium server connects to reserved devices with the Mac's
// ~/.android/adbkey. `mercury up` writes that key's fingerprint to
// MERCURY_TRUSTED_ADB_KEYS, so automation through Mercury's Appium works without
// anyone adding the key to their account. The key is trusted only while the
// device is reserved, like a key of the reserving user.
export const trustedAdbKeys = (value = process.env.MERCURY_TRUSTED_ADB_KEYS) =>
    new Set((value || '').split(',').map(key => key.trim().toLowerCase()).filter(Boolean))

export default syrup.serial()
    .dependency(adb)
    .dependency(router)
    .dependency(push)
    .dependency(group)
    .dependency(solo)
    .dependency(urlformat)
    .dependency(connector)
    .dependency(identity)
    .dependency(data)
    .define(async(options, adb, router, push, group, solo, urlformat, connector, identity, data) => {
        const log = logger.createLogger('device:plugins:connect')
        let activeServer: TcpUsbServer | null = null
        const trustedKeys = trustedAdbKeys(options.trustedAdbKeys)
        let reserved = false
        const isTrusted = (key: Key) => reserved && trustedKeys.has(String(key.fingerprint).toLowerCase())

        const notify = async(key: Key) => {
            try {
                const currentGroup = await group.get()
                push.send([
                    solo.channel,
                    wireutil.pack(JoinGroupByAdbFingerprintMessage, {
                        serial: options.serial,
                        fingerprint: key.fingerprint,
                        comment: key.comment,
                        currentGroup: currentGroup?.group
                    })
                ])
            }
            catch(e) {
                push.send([
                    solo.channel,
                    wireutil.pack(JoinGroupByAdbFingerprintMessage, {
                        serial: options.serial,
                        fingerprint: key.fingerprint,
                        comment: key.comment
                    })
                ])
            }
        }

        const plugin = {
            serial: options.serial,
            port: options.connectPort,
            url: urlformat(options.connectUrlPattern, options.connectPort, identity.model, data ? data.name.id : ''),
            auth: (key: Key): boolean => false,
            start: () => new Promise((resolve, reject) => {
                log.info('Starting connect plugin')

                // Rejoining via AutoGroupMessage can replace the automation
                // group or its authentication policy on an ADB reconnect.
                const auth = async(key: Key) => {
                    if (registeredKeys.has(key.fingerprint) || isTrusted(key)) {
                        return
                    }
                    pendingKey = key
                    await notify(key)
                    if (!plugin.auth(key)) {
                        throw new Error('Auth failed')
                    }
                }

                let listening = false
                const server = adb.createTcpUsbBridge(plugin.serial, {auth})
                    .once('listening', () => {
                        listening = true
                        log.info(`Listening on port ${plugin.port}`)
                        resolve(plugin.url)
                    })
                    .on('error', error => {
                        log.error('ADB bridge error for %s: %s', plugin.serial, error.message)
                        if (!listening) {
                            activeServer = null
                            reject(error)
                        }
                    })
                    .on('connection', conn => {
                        // @ts-ignore
                        log.info('New remote ADB connection from %s', conn.remoteAddress)
                        conn.on('userActivity', () => group.keepalive())
                    })

                activeServer = server
                server.listen(plugin.port)
            }),
            stop: async() => {
                if (!activeServer) {
                    return
                }

                log.info('Stop connect plugin')

                pendingKey = null

                const waitServerClose = new Promise<void>((resolve) => {
                    activeServer!.on('close', () => {
                        resolve()
                    })
                })

                activeServer.end()
                activeServer.close()
                await waitServerClose

                activeServer = null
            },
            end: async() => {
                if (connector.started && activeServer) {
                    activeServer.end()
                }
            }
        }

        let registeredKeys = new Set<string>()
        let pendingKey: Key | null = null
        router.on(AdbKeysUpdatedMessage, () => {
            if (pendingKey) {
                void notify(pendingKey).catch(error => log.error('ADB notification failed: %s', error))
            }
        })

        group.on('join', (_, keys) => {
            reserved = true
            registeredKeys = new Set(keys)
            pendingKey = null
            plugin.auth = key => !registeredKeys.size || registeredKeys.has(key.fingerprint)
        })

        group.on('autojoin', (id, joined) => {
            if (!joined && !registeredKeys.size) {
                plugin.auth = () => false
            }
            if (joined) {
                reserved = true
                registeredKeys = new Set([id])
                pendingKey = null
                plugin.auth = key => registeredKeys.has(key.fingerprint)
            }
        })

        connector.init({
            serial: options.serial,
            storageUrl: options.storageUrl,
            urlWithoutAdbPort: options.urlWithoutAdbPort,
            deviceType: DEVICE_TYPE.ANDROID,
            handlers: plugin
        })

        lifecycle.observe(() => connector.stop())
        group.on('leave', () => {
            reserved = false
            registeredKeys.clear()
            pendingKey = null
            connector.stop()
            plugin.auth = (key) => false
        })
    })
