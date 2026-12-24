import syrup from '@devicefarmer/stf-syrup'
import browsers from '@devicefarmer/stf-browser-db'
import logger from '../../../util/logger.js'
import wire from '../../../wire/index.js'
import wireutil from '../../../wire/util.js'
import router from '../../base-device/support/router.js'
import push from '../../base-device/support/push.js'
import adb from '../support/adb.js'
import formFactor from '../support/form-factor.js'
import service from './service.js'
import {BrowserClearMessage, BrowserOpenMessage} from '../../../wire/wire.js'

// These have no "//", and "tel:112" looks like a host with a port.
const LINK_WITHOUT_HOST = /^(?:geo|intent|mailto|mms|mmsto|package|sms|smsto|tel|voicemail):/i

const mapping = (function() {
    var list = Object.create(null)
    Object.keys(browsers).forEach(function(id) {
        var browser = browsers[id]
        if (browser.platforms.android) {
            list[browser.platforms.android.package] = id
        }
    })
    return list
})()
export default syrup.serial()
    .dependency(router)
    .dependency(push)
    .dependency(adb)
    .dependency(service)
    .dependency(formFactor)
    .define(function(options, router, push, adb, service, formFactor) {
        var log = logger.createLogger('device:plugins:browser')
        function pkg(component) {
            return component.split('/', 1)[0]
        }
        function appReducer(acc, app) {
            var packageName = pkg(app.component)
            var browserId = mapping[packageName]
            if (!browserId) {
                log.info('Unmapped browser "%s"', packageName)
                return acc
            }
            acc.push({
                id: app.component,
                type: browserId,
                name: browsers[browserId].name,
                selected: app.selected,
                system: app.system
            })
            return acc
        }
        function compareIgnoreCase(a, b) {
            var la = (a || '').toLowerCase()
            var lb = (b || '').toLowerCase()
            if (la === lb) {
                return 0
            }
            else if (la < lb) {
                return -1
            }
            else {
                return 1
            }
        }
        function updateBrowsers(data) {
            log.info('Updating browser list')
            push.send([
                wireutil.global,
                wireutil.envelope(new wire.DeviceBrowserMessage(options.serial, data.selected, data.apps.reduce(appReducer, []).sort(function(appA, appB) {
                    return compareIgnoreCase(appA.name, appB.name)
                })))
            ])
        }
        function loadBrowsers() {
            log.info('Loading browser list')
            return service.getBrowsers()
                .then(updateBrowsers)
        }
        function ensureHttpProtocol(url) {
        // Check for '://' because a protocol-less URL might include
        // a username:password combination.
            return (url.indexOf('://') === -1 && !LINK_WITHOUT_HOST.test(url) ? 'http://' : '') + url
        }

        // Android TV comes without a browser. A stub takes the web addresses in its place, successfully and to no effect.
        async function opensNothing(url) {
            if (!formFactor.tv) {
                return false
            }
            const app = await adb.getDevice(options.serial)
                .execOut(['cmd', 'package', 'resolve-activity', '--brief', '-a', 'android.intent.action.VIEW', '-d', url], 'utf8')
                .catch(() => '')
            return String(app).includes('frameworkpackagestubs')
        }

        service.on('browserPackageChange', updateBrowsers)
        router.on(BrowserOpenMessage, async function(channel, message) {
            const url = ensureHttpProtocol(message.url)
            const link = message.browser ? `"${url}" in "${message.browser}"` : `"${url}"`
            const reply = wireutil.reply(options.serial)
            log.info('Opening %s', link)
            try {
                if (!message.browser && await opensNothing(url)) {
                    throw new Error('no app on this TV opens web addresses')
                }
                await adb.getDevice(options.serial).startActivity({
                    action: 'android.intent.action.VIEW',
                    component: message.browser,
                    data: url
                })
                push.send([
                    channel,
                    reply.okay()
                ])
            }
            catch (/** @type {any} */ err) {
                log.error('Failed to open %s: %s', link, err?.message || err)
                push.send([
                    channel,
                    reply.fail()
                ])
            }
        })
        router.on(BrowserClearMessage, function(channel, message) {
            log.info('Clearing "%s"', message.browser)
            var reply = wireutil.reply(options.serial)
            adb.getDevice(options.serial).clear(pkg(message.browser))
                .then(function() {
                    push.send([
                        channel,
                        reply.okay()
                    ])
                })
                .catch(function(err) {
                    log.error('Failed to clear "%s": %s', message.browser, err)
                    push.send([
                        channel,
                        reply.fail()
                    ])
                })
        })
        return loadBrowsers()
    })
