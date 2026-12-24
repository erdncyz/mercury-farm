import {v4 as uuidv4} from 'uuid'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import router from '../../base-device/support/router.js'
import push from '../../base-device/support/push.js'
import storage from '../../base-device/support/storage.js'
import deviceutil from '../../../util/deviceutil.js'
import {InstallMessage, UninstallMessage} from '../../../wire/wire.js'
import {installArchive, installErrorCode, launchApp, reasonOf, uninstallApp} from './util/app-install.js'

export default syrup.serial()
    .dependency(router)
    .dependency(push)
    .dependency(storage)
    .define(function(options, router, push, storage) {
        const log = logger.createLogger('ios-device:plugins:install')
        const reply = wireutil.reply(options.serial)
        const isSimulator = Boolean(options.isSimulator)

        router.on(InstallMessage, async function(channel, message) {
            log.info('Installing application from "%s"', message.href)
            const sendProgress = (data, progress) =>
                push.send([channel, reply.progress(data, progress)])

            sendProgress('starting', 0)
            let download
            let progressTimer
            try {
                const stopProgressUp = deviceutil.progressUp(sendProgress)
                try {
                    download = await storage.download(message.href, channel, message.jwt, null, uuidv4() + '.zip')
                }
                finally {
                    stopProgressUp()
                }

                let guesstimate = 60
                sendProgress('installing_app', guesstimate)
                progressTimer = setInterval(() => {
                    guesstimate = Math.min(95, guesstimate + 1.5 * (95 - guesstimate) / 35)
                    sendProgress('installing_app', Math.round(guesstimate))
                }, 250)
                const bundleId = await installArchive(options.serial, download.path, isSimulator)
                clearInterval(progressTimer)
                log.info('Installed "%s"', bundleId)
                let launchError
                if (message.launch) {
                    sendProgress('launching_app', 100)
                    await launchApp(options.serial, bundleId, isSimulator).catch(error => {
                        log.warn('Could not launch "%s": %s', bundleId, error.message)
                        launchError = reasonOf(error)
                    })
                }
                push.send([channel, reply.okay('INSTALL_SUCCEEDED', {pkg: bundleId, launchError})])
            }
            catch (/** @type {any} */ error) {
                clearInterval(progressTimer)
                log.error('Installation of package failed: %s', error.message)
                push.send([channel, reply.fail(installErrorCode(error))])
            }
            finally {
                await download?.cleanup()
            }
        })

        router.on(UninstallMessage, async(channel, {packageName}) => {
            try {
                await uninstallApp(options.serial, packageName, isSimulator)
                log.info('Uninstalled "%s"', packageName)
                push.send([channel, reply.okay()])
            }
            catch (/** @type {any} */ error) {
                log.error('Could not uninstall "%s": %s', packageName, error.message)
                push.send([channel, reply.fail(reasonOf(error))])
            }
        })
    })
