import syrup from '@devicefarmer/stf-syrup'
import push from '../../base-device/support/push.js'
import router from '../../base-device/support/router.js'
import group from '../../base-device/plugins/group.js'
import sdb from './sdb/index.js'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import webinspector from './webinspector/index.js'
import {GetInstalledApplications, KillDeviceApp, LaunchDeviceApp, TerminateDeviceApp} from '../../../wire/wire.js'

export default syrup.serial()
    .dependency(push)
    .dependency(router)
    .dependency(sdb)
    .dependency(webinspector)
    .dependency(group)
    .define((options, push, router, sdb, webinspector, group) => {
        const log = logger.createLogger('tizen-device:plugins:launcher')
        const reply = wireutil.reply(options.serial)

        const success = (channel, body) => push.send([channel, reply.okay('success', body)])
        const fail = (channel, err) => {
            log.error(err)
            push.send([channel, reply.fail(err?.message || String(err))])
        }

        // One after another: an app that is still being opened cannot be closed, nor opened a second time.
        let turn = Promise.resolve()

        /**
         * @template T
         * @param {() => Promise<T>} work
         * @returns {Promise<T>}
         */
        const inTurn = (work) => {
            const result = turn.then(work)
            turn = result.then(() => {}, () => {})
            return result
        }

        const close = async(force = true) => {
            const {app} = plugin
            if (!app) {
                return {result: true} // nothing is open any more, which is what was asked for
            }
            try {
                await sdb.killApp(app.pkg, force)
                plugin.app = null
                webinspector.detach()

                return {result: true}
            }
            catch (/** @type {any} */ err) {
                log.error('Could not close "%s": %s', app.pkg, err?.message)
                return {result: false, error: err?.message || String(err)}
            }
        }

        const open = async(pkg) => {
            await close()

            const app = await sdb.debugApp(pkg)
            plugin.app = app
            try {
                await sdb.forwardPort(options.appInspectPort, app.port)
                await webinspector.start([
                    {host: options.host, port: app.port},
                    {host: '127.0.0.1', port: options.appInspectPort}
                ])
            }
            catch (err) {
                await close()
                throw err
            }
            log.info('Opened "%s"', pkg)
            return app
        }

        const plugin = {

            /** @type {{pkg: string, pid: number, port: number} | null} */
            app: null,

            /** @param {boolean} [force] */
            killApp: force => inTurn(() => close(force)),

            /**
             * Opens an app for inspection, in place of the one Mercury opened before.
             * @param {string} pkg
             */
            openApp: pkg => inTurn(() => open(pkg)),

            start: () => {
                group.on('join', () => plugin.killApp())
                group.on('leave', () => {
                    webinspector.stop()
                    // Once more after the app that may still be opening.
                    plugin.killApp().then(() => webinspector.stop())
                })

                router
                    .on(GetInstalledApplications, channel => sdb.getApps()
                        .then(apps => success(channel, Object.fromEntries(apps)))
                        .catch(err => fail(channel, err))
                    )

                    .on(LaunchDeviceApp, (channel, message) => plugin.openApp(message.pkg)
                        .then(app => success(channel, app))
                        .catch(err => fail(channel, err))
                    )

                    .on(TerminateDeviceApp, async(channel) =>
                        success(channel, await plugin.killApp(false))
                    )
                    .on(KillDeviceApp, async(channel) =>
                        success(channel, await plugin.killApp(true))
                    )
            }
        }

        return plugin
    })
