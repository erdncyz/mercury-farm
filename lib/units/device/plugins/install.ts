import fs from 'fs/promises'
import util from 'util'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import * as promiseutil from '../../../util/promiseutil.js'
import {Utils} from '@u4/adbkit'
import adb from '../support/adb.js'
import router from '../../base-device/support/router.js'
import push from '../../base-device/support/push.js'
import storage from '../../base-device/support/storage.js'
import formFactor from '../support/form-factor.js'
import {InstallMessage, UninstallMessage} from '../../../wire/wire.js'

interface InstallOptions {
    serial: string
    [key: string]: any
}

interface Manifest {
    package: string
    application: {
        launcherActivities: any[]
        leanbackLauncherActivities?: any[]
        [key: string]: any
    }
    [key: string]: any
}

/**
 * The launcher entry to start after an installation. A TV opens the leanback entry, and an app
 * made only for TVs has no other; everything else opens the regular one when there is one.
 */
export const launcherEntry = ({application}: Manifest, tv: boolean): {activities: any[], category: string} | undefined => {
    const entries = [
        {activities: application.launcherActivities, category: 'android.intent.category.LAUNCHER'},
        {activities: application.leanbackLauncherActivities || [], category: 'android.intent.category.LEANBACK_LAUNCHER'}
    ]
    return (tv ? entries.reverse() : entries).find(({activities}) => activities.length > 0)
}

/**
 * The names of these launcher entries, the likeliest first. An app with several icons has an entry for each and keeps
 * all but one switched off. It changes them while it runs, so an entry can be on that is off in the manifest.
 */
const namesOf = (activities: any[]): string[] => {
    const names = activities
        .filter(activity => typeof activity?.name === 'string' && activity.name.length > 0)
        .sort((a, b) => Number(a.enabled === false) - Number(b.enabled === false))
        .map(({name}) => name)
    return names.length > 0 ? names : ['.MainActivity']
}

export default syrup.serial()
    .dependency(adb)
    .dependency(router)
    .dependency(push)
    .dependency(storage)
    .dependency(formFactor)
    .define((options: InstallOptions, adb: any, router: any, push: any, storage: any, formFactor: {tv: boolean}) => {
        const log = logger.createLogger('device:plugins:install')
        const reply = wireutil.reply(options.serial)
        const isUnknownPackageError = (err: any): boolean => /Unknown package:/i.test(err?.message || String(err))

        router.on(InstallMessage, async (channel: string, message: any) => {
            let manifest: Manifest
            let pkg: string
            try {
                manifest = JSON.parse(message.manifest)
                pkg = manifest.package
            }
            catch (err: any) {
                // The page reads the manifest from the uploaded file. Other clients may leave it out.
                log.warn('Unable to install "%s" without its manifest: %s', message.href, err?.message)
                push.send([
                    channel,
                    reply.fail('INSTALL_PARSE_FAILED_BAD_MANIFEST')
                ])
                return
            }
            const installFlags: string[] = message.installFlags
            const isApi: boolean = message.isApi
            const jwt: string = message.jwt

            log.info('Installing package "%s" from "%s"', pkg, message.href)

            const sendProgress = (data: string, progress: number): void => {
                if (!isApi) {
                    push.send([
                        channel,
                        reply.progress(data, progress)
                    ])
                }
            }

            const pushApp = async (channel: string): Promise<string> => {
                const {path, cleanup} = await storage.download(message.href, channel, jwt)
                try {
                    const stats = await fs.stat(path)

                    log.info(`Downloaded file. Size: ${stats.size}`)
                    log.info('Started pushing apk')

                    const target = '/data/local/tmp/install_app.apk'
                    const transfer = await adb.getDevice(options.serial)
                        .push(path, target, 0o755)

                    let transferError: Error | undefined
                    transfer.on('error', (error: Error) => transferError = error)

                    await transfer.waitForEnd()
                    if (transferError) {
                        throw new Error(`Push transfer error: ${transferError}`)
                    }

                    log.info('Push completed successfully')

                    // small delay to ensure file system sync
                    await new Promise(r => setTimeout(r, 500))

                    const apkstats = await adb.getDevice(options.serial).stat(target)
                    if (apkstats.size === 0) {
                        throw new Error('File was pushed but has zero size')
                    }

                    log.info(`File verification successful. Stats: ${JSON.stringify(apkstats)}`)

                    sendProgress('pushing_app', 50)

                    return target
                }
                finally {
                    await cleanup()
                }
            }

            const install = async (installCmd: string, attempt = 0): Promise<void> => {
                const r = await adb.getDevice(options.serial).shell(installCmd)
                const buffer = await Utils.readAll(r)
                const result = buffer.toString()
                log.info('Installing result ' + result)
                if (!result.includes('Success')) {
                    // The API does not know which app it installs, so nothing can be removed for it.
                    if (!attempt && !isApi && /INSTALL_PARSE_FAILED_INCONSISTENT_CERTIFICATES|INSTALL_FAILED_VERSION_DOWNGRADE/.test(result)) {
                        log.info('Uninstalling "%s" first due to inconsistent certificates', pkg)
                        await adb.getDevice(options.serial).uninstall(pkg)
                        return install(installCmd, 1)
                    }

                    throw new Error(result.trim())
                }

                let launchError = ''
                if (message.launch) {
                    const launcher = launcherEntry(manifest, formFactor.tv)
                    if (launcher) {
                        // Launch the activity the manifest declares for the launcher. Apps
                        // name it freely (SplashActivity, an alias, ...), so guessing
                        // .MainActivity fails with "Activity class ... does not exist".
                        // The name is relative (".Foo") or fully qualified; am accepts both.
                        const device = adb.getDevice(options.serial)

                        // Progress 90%
                        sendProgress('launching_app', 90)

                        // The package is installed at this point; a launch failure must not
                        // report the whole installation as failed.
                        for (const activityName of namesOf(launcher.activities)) {
                            const launchActivity = {
                                action: 'android.intent.action.MAIN',
                                component: util.format('%s/%s', pkg, activityName),
                                category: [launcher.category],
                                flags: 0x10200000
                            }

                            log.info('Launching activity with action "%s" on component "%s"', launchActivity.action, launchActivity.component)
                            try {
                                await device.startActivity(launchActivity)
                                launchError = ''
                            }
                            catch (err: any) {
                                launchError = err?.message || String(err)
                            }
                            // Android says so about an entry that is switched off, then the next one has its turn.
                            if (!/does not exist/.test(launchError)) {
                                break
                            }
                        }
                        if (launchError) {
                            log.warn('Installed "%s" but could not launch it: %s', pkg, launchError)
                        }
                        sendProgress('launching_app', 100)
                    }
                }
                push.send([
                    channel,
                    reply.okay('Installed successfully', launchError && {launchError})
                ])
            }

            try {
                // Progress 0%
                sendProgress('pushing_app', 0)
                const apkPath = await pushApp(channel)

                let installCmd = 'pm install '
                if (installFlags.length > 0) {
                    installCmd += installFlags.join(' ') + ' '
                }

                installCmd += apkPath

                log.info('Install command: ' + installCmd)
                sendProgress('installing_app', 50)

                await promiseutil.periodicNotify(
                    install(installCmd),
                    250
                )
            }
            catch (err: any) {
                const reason = err?.message || String(err)
                const isTimeout = err?.name === 'TimeoutError' || reason.includes('timeout')

                log.error('Installation of package "%s" failed: %s', pkg, isTimeout ? err.stack : reason)
                push.send([
                    channel,
                    reply.fail(isTimeout ? 'INSTALL_ERROR_TIMEOUT' : reason)
                ])
            }
        })

        router.on(UninstallMessage, async (channel: string, message: any) => {
            log.info('Uninstalling "%s"', message.packageName)
            try {
                await adb.getDevice(options.serial).uninstall(message.packageName)
                push.send([
                    channel,
                    reply.okay('success')
                ])
            }
            catch (err: any) {
                if (isUnknownPackageError(err)) {
                    log.info('Uninstall skipped; package is already absent: %s', message.packageName)
                    push.send([
                        channel,
                        reply.okay('success')
                    ])
                    return
                }

                log.error('Uninstallation failed: %s', err)
                push.send([
                    channel,
                    reply.fail('fail')
                ])
            }
        })
    })
