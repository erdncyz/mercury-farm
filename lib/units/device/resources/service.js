import util from 'util'
import {setTimeout as delay} from 'node:timers/promises'
import syrup from '@devicefarmer/stf-syrup'
import semver from 'semver'
import * as pathutil from '../../../util/pathutil.cjs'
import * as streamutil from '../../../util/streamutil.js'
import logger from '../../../util/logger.js'
import {Adb} from '@u4/adbkit'
import adb from '../support/adb.js'
import {loadServiceWire} from './service-wire.js'

const KEYBOARD_ATTEMPTS = 5
const KEYBOARD_RETRY_MS = 1000

export default syrup.serial()
    .dependency(adb)
    .define(function(options, adb) {
        let log = logger.createLogger('device:resources:service')
        let STFServiceResource = {
            requiredVersion: '3.0.0',
            pkg: 'jp.co.cyberagent.stf',
            main: 'jp.co.cyberagent.stf.Agent',
            apk: pathutil.vendor('STFService/STFService.apk'),
            wire: loadServiceWire(pathutil.vendor('STFService/wire.proto')),
            startIntent: {
                action: 'jp.co.cyberagent.stf.ACTION_START',
                component: 'jp.co.cyberagent.stf/.Service'
            },
            path: '',
            selectKeyboard
        }

        // Typed text goes through this keyboard; while another one is chosen it is lost without a trace.
        // One call does it all: two can arrive in the other order, and Android does not choose a keyboard
        // that is not enabled yet. Right after the installation it may not even know this one.
        // It listens for text once it has been on the screen, where Android does not show it while the
        // device has another keyboard (emulators, Bluetooth keyboards) unless this setting asks for it.
        async function selectKeyboard() {
            const keyboard = `${STFServiceResource.pkg}/.ADBKeyBoardService`
            const command = [
                `ime enable ${keyboard}`,
                'settings put secure show_ime_with_hard_keyboard 1',
                `ime set ${keyboard}`,
                'settings get secure default_input_method'
            ].join('; ')
            let output = ''
            try {
                for (let attempt = 1; attempt <= KEYBOARD_ATTEMPTS; attempt++) {
                    if (attempt > 1) {
                        await delay(KEYBOARD_RETRY_MS)
                    }
                    output = String(await adb.getDevice(options.serial).shell(command).then(Adb.util.readAll)).trim()
                    if (output.endsWith(keyboard)) {
                        return
                    }
                }
                throw new Error(output)
            }
            catch (err) {
                log.warn('Text typed on the page will not reach the device, its keyboard could not be chosen: %s', err?.message || err)
            }
        }
        // am startservice -a jp.co.cyberagent.stf.ACTION_START jp.co.cyberagent.stf/.Service
        function getPath() {
            log.info('Calling getPath()')
            return adb.getDevice(options.serial).shell(['pm', 'path', STFServiceResource.pkg])
                .then(function(out) {
                    return streamutil.findLine(out, (/^package:/))
                        .timeout(15000)
                        .then(function(line) {
                            log.info(`getPath pm exec returned ${line}`)
                            return line.substr(8)
                        })
                })
        }
        function install() {
            const installApk = () =>
                adb.getDevice(options.serial).install(STFServiceResource.apk)
                    .then(function() {
                        log.info('Installed sucessfully')
                        return getPath()
                    })

            log.info('Checking whether we need to install STFService')
            return getPath()
                .then(function(installedPath) {
                    log.info('Running version check')
                    return adb.getDevice(options.serial).shell(util.format("CLASSPATH='%s' exec app_process /system/bin '%s' --version 2>/dev/null", installedPath, STFServiceResource.main))
                        .then(function(out) {
                            return streamutil.readAll(out)
                                .timeout(10000)
                                .then(function(buffer) {
                                    let version = buffer.toString()
                                    if (semver.satisfies(version, STFServiceResource.requiredVersion)) {
                                        return installedPath
                                    }
                                    else {
                                        throw new Error(util.format('Incompatible version %s', version))
                                    }
                                })
                        })
                })
                .catch(async function(err) {
                    log.warn('STFService validation failed, reinstalling: %s', err?.message || err)

                    try {
                        await adb.getDevice(options.serial).uninstall(STFServiceResource.pkg)
                    }
                    catch (/** @type {any} */ uninstallErr) {
                        log.info('STFService uninstall skipped: %s', uninstallErr?.message || uninstallErr)
                    }

                    log.info('Installing STFService')
                    try {
                        return await installApk()
                    }
                    catch (installErr) {
                        log.error('STFService install failed: %s', installErr?.message || installErr)
                        throw installErr
                    }
                })
        }
        function setPermission(path) {
            const isGrantPermissionDenied = (output) =>
                /SecurityException/i.test(output) &&
                /GRANT_RUNTIME_PERMISSIONS|grantRuntimePermission/i.test(output)

            const grantPermission = (permission) =>
                adb.getDevice(options.serial).shell([
                    'pm', 'grant', STFServiceResource.pkg, permission
                ])
                    .then(Adb.util.readAll)
                    .then(function(out) {
                        const output = out.toString()

                        if (isGrantPermissionDenied(output)) {
                            log.info('permission grant skipped (%s): shell user cannot grant runtime permissions', permission)

                            return
                        }

                        log.debug('permission grant output (%s): %s', permission, output)
                    })
                    .catch((err) => {
                        // Older Android versions don't know some permissions; keep initialization moving.
                        log.debug('permission grant skipped (%s): %s', permission, err?.message || err)
                    })

            return grantPermission('android.permission.BLUETOOTH_CONNECT')
                .then(() => grantPermission('android.permission.SYSTEM_ALERT_WINDOW'))
                .then(() => path)
        }
        return install()
            .then(setPermission)
            .then(function(path) {
                selectKeyboard()
                log.info('STFService up to date')
                STFServiceResource.path = path
                return STFServiceResource
            })
    })
