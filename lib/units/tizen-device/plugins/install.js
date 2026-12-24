import {extname} from 'path'
import {v4 as uuidv4} from 'uuid'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import router from '../../base-device/support/router.js'
import push from '../../base-device/support/push.js'
import storage from '../../base-device/support/storage.js'
import sdb from './sdb/index.js'
import launcher from './launcher.js'
import {readPackageId} from './util/package-id.js'
import deviceutil from '../../../util/deviceutil.js'
import {InstallMessage, UninstallMessage} from '../../../wire/wire.js'

/** The code the page explains, or the TV's own words. */
export const installError = message =>
    /certificat|signature|failed\[118/i.test(message) ? 'INSTALL_ERROR_APP_SIGNING' : message

export default syrup.serial()
    .dependency(router)
    .dependency(push)
    .dependency(storage)
    .dependency(sdb)
    .dependency(launcher)
    .define((options, router, push, storage, sdb, launcher) => {
        const log = logger.createLogger('tizen-device:plugins:install')
        const reply = wireutil.reply(options.serial)

        router.on(InstallMessage, async function(channel, message) {
            log.info('Installing application from "%s"', message.href)
            const sendProgress = (data, progress) =>
                push.send([channel, reply.progress(data, progress)])

            sendProgress('starting', 0)
            let download
            try {
                const extension = extname(message.href).toLowerCase() === '.tpk' ? '.tpk' : '.wgt'
                const stopProgressUp = deviceutil.progressUp(sendProgress)
                try {
                    download = await storage.download(message.href, channel, message.jwt || '', '', uuidv4() + extension)
                }
                finally {
                    stopProgressUp()
                }

                const pkg = await readPackageId(download.path)
                sendProgress('installing_app', 50)
                await sdb.install(download.path, pkg, percent =>
                    sendProgress('installing_app', 50 + Math.round(percent * 0.45))
                )
                log.info('Installed "%s"', pkg)

                /** @type {{pkg: string, launchError?: string}} */
                const result = {pkg}
                if (message.launch) {
                    sendProgress('launching_app', 95)
                    await launcher.openApp(pkg).catch(err => {
                        log.warn('Could not open "%s": %s', pkg, err.message)
                        result.launchError = err.message
                    })
                }
                push.send([channel, reply.okay('INSTALL_SUCCEEDED', result)])
            }
            catch (/** @type {any} */ err) {
                log.error('Installation of package failed: %s', err?.message)
                push.send([channel, reply.fail(installError(err?.message || String(err)))])
            }
            finally {
                await download?.cleanup()
            }
        })

        router.on(UninstallMessage, async function(channel, message) {
            log.info('Uninstalling "%s"', message.packageName)
            try {
                if (launcher.app?.pkg === message.packageName) {
                    await launcher.killApp(true)
                }
                await sdb.uninstall(message.packageName)
                push.send([channel, reply.okay('success')])
            }
            catch (/** @type {any} */ err) {
                log.error('Uninstallation failed: %s', err?.message)
                push.send([channel, reply.fail(err?.message || String(err))])
            }
        })
    })
