import logger from '../../../../util/logger.js'
import Promise from 'bluebird'
import {Readable} from 'stream'
import syrup from '@devicefarmer/stf-syrup'
import wire from '../../../../wire/index.js'
import {WireRouter} from '../../../../wire/router.js'
import wireutil from '../../../../wire/util.js'
import * as iosutil from '../util/iosutil.js'
import push from '../../../base-device/support/push.js'
import sub from '../../../base-device/support/sub.js'
import storage from '../../../base-device/support/storage.js'
import group from '../../../base-device/plugins/group.js'
import wdaClient from './client.js'
import {createGestureTracker} from './manual.js'
import {wakeTaken} from '../screen/lock-teller.js'
import {Esp32Touch} from '../touch/esp32touch.js'
import {ApplyIosRuntimeSettingsMessage, BrowserOpenMessage, CapabilitiesMessage, DashboardOpenMessage, KeyDownMessage, KeyPressMessage, KeyUpMessage, PhysicalIdentifyMessage, ProbeMessage, RotateMessage, ScreenCaptureMessage, StoreOpenMessage, TapDeviceTreeElement, TouchDownMessage, TouchMoveIosMessage, TouchMoveMessage, TouchUpMessage, TypeMessage, UnlockDeviceMessage} from '../../../../wire/wire.js'

const WAKE_DELAY_MS = 500

export default syrup.serial()
    .dependency(push)
    .dependency(sub)
    .dependency(wdaClient)
    .dependency(group)
    .dependency(storage)
    .define((options, push, sub, wdaClient, group, storage) => {
        const log = logger.createLogger('wda:client')
        const tvRemote = options.tv ? wdaClient.tvRemote : null
        const sendCapabilities = hasCursor => push.send([
            wireutil.global,
            wireutil.pack(CapabilitiesMessage, {
                serial: options.serial,
                hasTouch: true,
                hasCursor,
                isSimulator: Boolean(options.isSimulator),
                foldable: Boolean(options.foldable),
                tv: Boolean(options.tv)
            })
        ])
        const Wda = {}
        const gestures = createGestureTracker()
        options.wdaClipboard = tvRemote ? {
            get: async() => {
                throw new Error('Apple TV has no clipboard')
            },
            // Pasting still works: the text is typed into the focused field.
            set: text => tvRemote.paste(text)
        } : {
            get: () => wdaClient.getClipBoard(),
            set: text => wdaClient.setClipBoard(text)
        }

        if (!tvRemote) {
            // WebDriverAgent does one thing after the other, and waking takes it three seconds: the page
            // that opens with this starts its session first, and then shows the phone waking.
            group.on('join', () => wakeTaken(options, () => Promise.delay(WAKE_DELAY_MS).then(() => wdaClient.wake())))
        }
        group.on('leave', () => {
            wdaClient.resetRuntimeSettings()
            options.setScreenCaptureMode?.('')
        })

        Wda.connect = () => {

            /**
             * @type {Esp32Touch | null}
             */
            let cursorDevice = null
            const screenSize = options.deviceInfo?.screenSize
            if (options.esp32Path && !screenSize) {
                log.warn('Device size is unknown; ESP32 touch is disabled for this session')
            }
            else if (options.esp32Path) {
                cursorDevice = new Esp32Touch(screenSize.width, screenSize.height, options.esp32Path)
                cursorDevice.on('paired', () => sendCapabilities(true))
                cursorDevice.on('disconnected', () => {
                    cursorDevice?.reboot()
                    sendCapabilities(false)
                })
                cursorDevice.on('ready', () => {
                    cursorDevice?.setName(options.deviceName)
                })
            }
            sub.on('message', new WireRouter()
                .on(KeyPressMessage, (channel, message) => {
                    // homeBtn() restores portrait coordinates itself after pressing home.
                    Promise.resolve()
                        .then(() => wdaClient.pressButton(message.key))
                        .catch(err => {
                            log.error('Error while pressing button %s: %s', message.key, err?.message || err)
                        })
                })
                .on(StoreOpenMessage, (channel, message) => {
                    wdaClient.pressButton('store')
                })
                .on(DashboardOpenMessage, (channel, message) => {
                    wdaClient.pressButton('settings')
                })
                .on(PhysicalIdentifyMessage, (channel, message) => {
                    wdaClient.pressButton('finder')
                })
                .on(TouchDownMessage, (channel, message) => {
                    if(cursorDevice?.state === 'paired') {
                        cursorDevice.press()
                    }
                    else if (gestures.down(message)) {
                        wdaClient.tap(message)
                    }
                })
                .on(TouchMoveIosMessage, (channel, message) => {
                    if(cursorDevice?.state !== 'paired') {
                        gestures.swiped()
                        wdaClient.swipe(message)
                    }
                })
                .on(TouchMoveMessage, (channel, message) => {
                    if(cursorDevice?.state === 'paired') {
                        cursorDevice.move(message.x, message.y)
                    }
                    else {
                        gestures.move(message)
                    }
                })
                .on(TouchUpMessage, (channel, message) => {
                    if(cursorDevice?.state === 'paired') {
                        cursorDevice.release()
                        return
                    }
                    const swipe = gestures.up(message)
                    if (swipe === false) {
                        return
                    }
                    if (swipe) {
                        wdaClient.swipe(swipe)
                    }
                    wdaClient.touchUp()
                })
                .on(ApplyIosRuntimeSettingsMessage, (channel, message) => {
                    // Keep action timing independent of the viewer's network.
                    // Legacy saved video profiles must not override automatic capture.
                    wdaClient.updateRuntimeSettings({
                        ...message,
                        wdaMjpegQuality: wdaClient.runtimeSettings.wdaMjpegQuality,
                        wdaMjpegScaling: wdaClient.runtimeSettings.wdaMjpegScaling
                    })
                })
                .on(TapDeviceTreeElement, (channel, message) => {
                    wdaClient.tapDeviceTreeElement(message)
                })
                .on(TypeMessage, (channel, message) => {
                    log.verbose('wire.TypeMessage')
                    if (tvRemote) {
                        tvRemote.type(message.text)
                        return
                    }
                    wdaClient.typeText(message.text)
                })
                .on(KeyUpMessage, (channel, message) => tvRemote?.keyUp(message.key))
                .on(KeyDownMessage, (channel, message) => {
                    log.verbose('wire.KeyDownMessage')
                    if (tvRemote) {
                        tvRemote.keyDown(message.key)
                    }
                    else if (message.key === 'home') {
                        wdaClient.homeBtn()
                    }
                    else {
                        wdaClient.typeKey({value: [iosutil.asciiparser(message.key)]})
                    }
                })
                .on(UnlockDeviceMessage, () => wdaClient.setLocked(false))
                // Sent by "Repair touch" on the page, which waits for the answer, and to a device that was just
                // registered and has no user. Automation and the Inspector work in the same session, so it
                // stays while they do.
                .on(ProbeMessage, channel => group.get().then(async() => {
                    const reply = wireutil.reply(options.serial)
                    try {
                        if (group.isAutomation() || options.automating) {
                            throw new Error('Automation owns input')
                        }
                        await wdaClient.repair()
                        push.send([channel, reply.okay()])
                    }
                    catch (/** @type {any} */ error) {
                        log.warn('Touch was not repaired: %s', error.message)
                        push.send([channel, reply.fail(error.message)])
                    }
                }, () => {}))
                .on(BrowserOpenMessage, (channel, message) => {
                    const reply = wireutil.reply(options.serial)
                    wdaClient.openUrl(message).then(Boolean, () => false).then(opened => {
                        push.send([channel, opened ? reply.okay() : reply.fail()])
                    })
                })
                .on(RotateMessage, (channel, message) => {
                    if (tvRemote || wdaClient.isRotating) {
                        return
                    }
                    const rotation = iosutil.degreesToOrientation(message.rotation)
                    // The open iPhone Duo turns with AXe and reports where it ended up itself
                    wdaClient.rotateInnerScreen(message.rotation)
                        .then(rotated => {
                            if (rotated) {
                                return
                            }
                            return wdaClient.rotation({orientation: rotation}).then(() => {
                                push.send([
                                    wireutil.global,
                                    wireutil.envelope(new wire.RotationEvent(options.serial, message.rotation))
                                ])
                            })
                        })
                        .catch(err => {
                            log.error('Failed to rotate device to %s: %s', rotation, err)
                        })
                })
                .on(ScreenCaptureMessage, async(channel, message) => {
                    const reply = wireutil.reply(options.serial)
                    try {
                        const response = await wdaClient.screenshot()
                        // The client logs a failed request itself and resolves without a response
                        if (!response?.value) {
                            throw new Error('WebDriverAgent did not return a screenshot')
                        }
                        const image = Buffer.from(response.value, 'base64')
                        const file = await storage.store('image', Readable.from([image]), {
                            filename: `${options.serial}.png`,
                            contentType: 'image/png',
                            jwt: message.jwt
                        })
                        push.send([
                            channel,
                            reply.okay('success', file)
                        ])
                    }
                    catch (/** @type {any} */ err) {
                        log.error('Failed to get screenshot: %s', err)
                        push.send([
                            channel,
                            reply.fail(err.message)
                        ])
                    }
                })
                // These messages bypass the shared router, whose traffic is what
                // keeps the owner's session from timing out.
                .on('message', () => group.keepalive())
                .handler())
            sendCapabilities(false)
            return Promise.resolve()
        }
        return Wda
    })
