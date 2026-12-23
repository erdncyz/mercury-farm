import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../../util/logger.js'
import * as wire from '../../../../wire/wire.js'
import wireutil from '../../../../wire/util.js'
import push from '../../../base-device/support/push.js'
import router from '../../../base-device/support/router.js'
import group from '../../../base-device/plugins/group.js'
import {ManualControl} from './control.js'

export default syrup.serial()
    .dependency(push)
    .dependency(router)
    .dependency(group)
    .define((options, push, router, group) => {
        const log = logger.createLogger('ios-device:native')
        const control = options.control = new ManualControl(options, group)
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
        handle(wire.KeyDownMessage, message => control.press(message.key))
        handle(wire.StoreOpenMessage, () => control.press('store'))
        handle(wire.DashboardOpenMessage, () => control.press('settings'))
        handle(wire.PhysicalIdentifyMessage, () => control.press('finder'))
        handle(wire.TypeMessage, message => control.type(message.text))
        handle(wire.BrowserOpenMessage, message => control.openUrl(message.url))
        handle(wire.RotateMessage, message => control.rotate(message.rotation))
        handle(wire.UnlockDeviceMessage, () => control.unlock())
        router.on(wire.ScreenCaptureMessage, async channel => {
            const reply = wireutil.reply(options.serial)
            try {
                await group.get()
                const data = await options.nativeDevice.screenshot()
                const form = new FormData()
                form.append('file', new Blob([data], {type: 'image/png'}), 'screenshot.png')
                const res = await fetch(new URL('s/upload/image', options.storageUrl), {
                    method: 'POST', body: form, signal: AbortSignal.timeout(15000)
                })
                if (!res.ok) {
                    throw new Error('Image upload failed')
                }
                const result = await res.json()
                push.send([channel, reply.okay('success', result.resources.file)])
            }
            catch (error) {
                push.send([channel, reply.fail(error instanceof Error ? error.message : 'Capture failed')])
            }
        })
        push.send([wireutil.global, wireutil.pack(wire.CapabilitiesMessage, {
            serial: options.serial, hasTouch: true, hasCursor: false,
            isSimulator: Boolean(options.isSimulator), foldable: Boolean(options.foldable)
        })])
        return control
    })
