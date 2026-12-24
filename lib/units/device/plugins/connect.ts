import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import {AdbKeySeenMessage, JoinGroupByAdbFingerprintMessage} from '../../../wire/wire.js'
import wireutil from '../../../wire/util.js'
import {writeAdbKey} from '../../../util/adb-key.js'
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
import {Adb} from '@u4/adbkit'
import {AdbKeysUpdatedMessage} from '../../../wire/wire.js'

type Key = Awaited<ReturnType<typeof Adb.util.parsePublicKey>> & {
    verify(digest: string, signature: string): boolean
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
        const isRegistered = (key: Key) => registeredKeys.has(key.fingerprint) || isTrusted(key)

        // The bridge accepts the first signature of these keys. It asks every other computer for its key
        // and calls auth, but adb takes that for a refusal and reports "failed to authenticate" at first.
        const knownKeys: Key[] = []
        const seenKeys = new Map<string, Key>()
        const updateKnownKeys = () => {
            knownKeys.splice(0, knownKeys.length, ...[...seenKeys.values()].filter(isRegistered))
        }

        // The signature of another key makes verify throw. The bridge would end that connection
        // instead of asking for its key, and turn away everybody whose key is not known yet.
        const remember = (key: Key) => seenKeys.set(key.fingerprint, {
            ...key,
            verify(digest, signature) {
                try {
                    return key.verify(digest, signature)
                }
                catch {
                    return false
                }
            }
        })

        const learn = (key: Key) => {
            if (seenKeys.has(key.fingerprint)) {
                return
            }
            remember(key)
            updateKnownKeys()
            if (registeredKeys.has(key.fingerprint)) {
                push.send([
                    wireutil.global,
                    wireutil.pack(AdbKeySeenMessage, {
                        fingerprint: key.fingerprint,
                        publicKey: writeAdbKey(key)
                    })
                ])
            }
        }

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
                    if (isRegistered(key)) {
                        learn(key)
                        return
                    }
                    pendingKey = key
                    await notify(key)
                    if (!plugin.auth(key)) {
                        throw new Error('Auth failed')
                    }
                }

                let listening = false
                const server = adb.createTcpUsbBridge(plugin.serial, {auth, knownPublicKeys: knownKeys})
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

        group.on('join', async(_, keys, publicKeys = []) => {
            reserved = true
            registeredKeys = new Set(keys)
            pendingKey = null
            plugin.auth = key => !registeredKeys.size || registeredKeys.has(key.fingerprint)
            updateKnownKeys()
            for (const text of publicKeys) {
                try {
                    remember(await Adb.util.parsePublicKey(text) as Key)
                }
                catch (err: any) {
                    log.warn('Ignoring an ADB key that cannot be read: %s', err?.message)
                }
            }
            updateKnownKeys()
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
                updateKnownKeys()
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
            updateKnownKeys()
            pendingKey = null
            connector.stop()
            plugin.auth = (key) => false
        })
    })
