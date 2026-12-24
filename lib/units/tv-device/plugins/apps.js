import {extname} from 'node:path'
import syrup from '@devicefarmer/stf-syrup'
import {v4 as uuidv4} from 'uuid'
import deviceutil from '../../../util/deviceutil.js'
import logger from '../../../util/logger.js'
import {
    BrowserOpenMessage, GetInstalledApplications, InstallMessage, KillDeviceApp, LaunchDeviceApp, TerminateDeviceApp,
    UninstallMessage
} from '../../../wire/wire.js'
import push from '../../base-device/support/push.js'
import router from '../../base-device/support/router.js'
import storage from '../../base-device/support/storage.js'
import {createAnswer} from '../support/messages.js'
import screen from './screen.js'
import tv from './tv.js'

const PROGRESS = {pushing_app: 50, installing_app: 70, launching_app: 95}
// An address, or an app with what it should open: "dev?contentId=1234&mediaType=movie".
const LINK = /[:?]/

/**
 * Ids by name, the form the page expects. Two apps with the same name both stay in the list.
 *
 * @param {{id: string, name: string}[]} apps
 */
export const idsByName = apps => {
    const ids = new Map()
    for (const {id, name} of apps) {
        ids.set(ids.has(name) ? `${name} (${id})` : name, id)
    }
    return Object.fromEntries(ids)
}

export default syrup.serial()
    .dependency(router)
    .dependency(push)
    .dependency(storage)
    .dependency(tv)
    .dependency(screen)
    .define((options, router, push, storage, {driver}, screen) => {
        const log = logger.createLogger('tv-device:plugins:apps')
        const answer = createAnswer({serial: options.serial, push, log})

        const openLink = async link => {
            await driver.openLink(link)
            screen.hurry()
        }
        const openApp = async id => {
            await driver.launch(id)
            screen.hurry()
        }
        const close = async() => {
            await driver.closeApp()
            screen.hurry()
            return {result: true}
        }

        router
            .on(GetInstalledApplications, channel => answer(channel, 'Listing the apps', async() =>
                idsByName(await driver.apps())))
            .on(LaunchDeviceApp, (channel, {pkg}) => answer(channel, `Opening "${pkg}"`, () =>
                LINK.test(pkg) ? openLink(pkg) : openApp(pkg)))
            .on(BrowserOpenMessage, (channel, {url}) => answer(channel, `Opening "${url}"`, () => openLink(url)))
            .on(TerminateDeviceApp, channel => answer(channel, 'Closing the app', close))
            .on(KillDeviceApp, channel => answer(channel, 'Closing the app', close))
            .on(UninstallMessage, (channel, {packageName}) => answer(channel, `Removing "${packageName}"`, () =>
                driver.uninstall(packageName)))
            .on(InstallMessage, (channel, {href, launch, jwt}) => answer(channel, 'The installation', async progress => {
                log.info('Installing an app from "%s"', href)
                progress('starting', 0)
                const stopProgress = deviceutil.progressUp(progress)
                const file = await storage.download(href, channel, jwt || '', '', uuidv4() + extname(href)).finally(stopProgress)
                try {
                    const {id, launchError} = await driver.install(file.path, {
                        launch, onStage: stage => progress(stage, PROGRESS[stage])
                    })
                    log.info('Installed "%s"', id)
                    if (launchError) {
                        log.warn('Could not open "%s": %s', id, launchError.message)
                    }
                    screen.hurry()
                    return {pkg: id, ...launchError ? {launchError: launchError.message} : {}}
                }
                finally {
                    await file.cleanup()
                }
            }, 'INSTALL_SUCCEEDED'))
    })
