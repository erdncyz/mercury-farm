import {Readable} from 'stream'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../../util/logger.js'
import * as wire from '../../../../wire/wire.js'
import wireutil from '../../../../wire/util.js'
import push from '../../../base-device/support/push.js'
import router from '../../../base-device/support/router.js'
import storage from '../../../base-device/support/storage.js'
import group from '../../../base-device/plugins/group.js'
import {ManualControl} from './control.js'
import {TvControl} from './tv-control.js'
import {upright} from '../util/upright.js'
import {wakeTaken} from '../screen/lock-teller.js'

export default syrup.serial()
    .dependency(push)
    .dependency(router)
    .dependency(group)
    .dependency(storage)
    .define((options, push, router, group, storage) => {
        const log = logger.createLogger('ios-device:native')
        const control = options.control = options.tv ? new TvControl(options, group) : new ManualControl(options, group)
        options.releaseInput = () => control.release()
        options.closeInput = () => control.release({close: true})
        control.standby()
        // Successful input is silent; one line per session says whether input arrived at all.
        const stats = {touches: 0, failed: 0, lastError: ''}
        group.on('leave', () => {
            log.info('Manual input this session: %d touch events, %d failed%s',
                stats.touches, stats.failed, stats.lastError ? ` (last: ${stats.lastError})` : '')
            Object.assign(stats, {touches: 0, failed: 0, lastError: ''})
        })
        group.on('leave', options.releaseInput)
        const warn = error => {
            stats.failed++
            stats.lastError = error.message
            log.warn('Manual iOS input failed: %s', error.message, error)
        }
        // Appium wakes the phone itself.
        group.on('join', () => {
            if (!group.isAutomation()) {
                wakeTaken(options, () => control.enqueue(() => control.wake())).catch(warn)
            }
        })
        const touch = phase => (_, message) => {
            stats.touches++
            return control.sample(phase, message).catch(warn)
        }
        router.on(wire.TouchDownMessage, touch('down'))
        router.on(wire.TouchMoveMessage, touch('move'))
        router.on(wire.TouchUpMessage, touch('up'))
        const handle = (type, action) => router.on(type, (_, message) => control.enqueue(() => action(message)).catch(warn))
        handle(wire.TouchResetMessage, () => control.lift())
        handle(wire.KeyPressMessage, message => control.press(message.key))
        handle(wire.KeyDownMessage, message => control.keyDown(message.key))
        if (control instanceof TvControl) {
            handle(wire.KeyUpMessage, message => control.keyUp(message.key))
        }
        handle(wire.StoreOpenMessage, () => control.press('store'))
        handle(wire.DashboardOpenMessage, () => control.press('settings'))
        handle(wire.PhysicalIdentifyMessage, () => control.press('finder'))
        handle(wire.TypeMessage, message => control.type(message.text))
        router.on(wire.BrowserOpenMessage, async(channel, message) => {
            const reply = wireutil.reply(options.serial)
            try {
                const {opened} = await control.enqueue(() => control.openUrl(message.url))
                await opened
                push.send([channel, reply.okay()])
            }
            catch (/** @type {any} */ error) {
                log.warn('The link was not opened: %s', error.message)
                push.send([channel, reply.fail()])
            }
        })
        handle(wire.RotateMessage, message => control.rotate(message.rotation))
        handle(wire.UnlockDeviceMessage, () => control.unlock())
        // Sent by "Repair touch" on the page, which waits until touches arrive again. A phone that
        // nobody uses gets it too, once it is registered; that one has no answer to give.
        router.on(wire.ProbeMessage, channel => group.get().then(async() => {
            const reply = wireutil.reply(options.serial)
            try {
                await control.repair()
                push.send([channel, reply.okay()])
            }
            catch (/** @type {any} */ error) {
                warn(error)
                push.send([channel, reply.fail(error.message)])
            }
        }, () => {}))
        router.on(wire.ScreenCaptureMessage, async(channel, message) => {
            const reply = wireutil.reply(options.serial)
            try {
                await group.get()
                const data = await upright(await options.nativeDevice.screenshot(), options.display?.rotation)
                const file = await storage.store('image', Readable.from([data]), {
                    filename: 'screenshot.png', contentType: 'image/png', jwt: message.jwt
                })
                push.send([channel, reply.okay('success', file)])
            }
            catch (error) {
                push.send([channel, reply.fail(error instanceof Error ? error.message : 'Capture failed')])
            }
        })
        push.send([wireutil.global, wireutil.pack(wire.CapabilitiesMessage, {
            serial: options.serial, hasTouch: true, hasCursor: false,
            isSimulator: Boolean(options.isSimulator), foldable: Boolean(options.foldable), tv: Boolean(options.tv)
        })])
        return control
    })
