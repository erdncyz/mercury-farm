import logger from '../../../../util/logger.js'
import Promise from 'bluebird'
import request from 'postman-request'
import url from 'url'
import util from 'util'
import syrup from '@devicefarmer/stf-syrup'
import wire from '../../../../wire/index.js'
import {WireRouter} from '../../../../wire/router.js'
import wireutil from '../../../../wire/util.js'
import * as iosutil from '../util/iosutil.js'
import push from '../../../base-device/support/push.js'
import sub from '../../../base-device/support/sub.js'
import group from '../../../base-device/plugins/group.js'
import wdaClient from './client.js'
import {createGestureTracker} from './manual.js'
import {Esp32Touch} from '../touch/esp32touch.js'
import {ApplyIosRuntimeSettingsMessage, BrowserOpenMessage, DashboardOpenMessage, KeyDownMessage, KeyPressMessage, PhysicalIdentifyMessage, RotateMessage, ScreenCaptureMessage, StoreOpenMessage, TapDeviceTreeElement, TouchDownMessage, TouchMoveIosMessage, TouchMoveMessage, TouchUpMessage, TypeMessage} from '../../../../wire/wire.js'
export default syrup.serial()
    .dependency(push)
    .dependency(sub)
    .dependency(wdaClient)
    .dependency(group)
    .define((options, push, sub, wdaClient, group) => {
        const log = logger.createLogger('wda:client')
        // Sent with every capabilities update, so a later one does not reset them
        const simulator = Boolean(options.isSimulator)
        const foldable = Boolean(options.foldable)
        const Wda = {}
        const gestures = createGestureTracker()
        options.wdaClipboard = {
            get: () => wdaClient.getClipBoard(),
            set: text => wdaClient.setClipBoard(text)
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
                cursorDevice.on('paired', () => {
                    push.send([
                        wireutil.global,
                        wireutil.envelope(new wire.CapabilitiesMessage(options.serial, true, true, simulator, foldable))
                    ])
                })
                cursorDevice.on('disconnected', () => {
                    cursorDevice?.reboot()
                    push.send([
                        wireutil.global,
                        wireutil.envelope(new wire.CapabilitiesMessage(options.serial, true, false, simulator, foldable))
                    ])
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
                    log.verbose('wire.TypeMessage: ', message)
                    wdaClient.typeKey({value: [iosutil.asciiparser(message.text)]})
                })
                .on(KeyDownMessage, (channel, message) => {
                    log.verbose('wire.KeyDownMessage: ', message)
                    if (message.key === 'home') {
                        wdaClient.homeBtn()
                    }
                    else {
                        wdaClient.typeKey({value: [iosutil.asciiparser(message.key)]})
                    }
                })
                .on(BrowserOpenMessage, (channel, message) => {
                    wdaClient.openUrl(message)
                })
                .on(RotateMessage, (channel, message) => {
                    if (wdaClient.isRotating) {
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
                            log.error('Failed to rotate device to : ', rotation, err)
                        })
                })
                .on(ScreenCaptureMessage, (channel, message) => {
                    wdaClient.screenshot()
                        .then(response => {
                            let reply = wireutil.reply(options.serial)
                            let args = {
                                url: url.resolve(options.storageUrl, util.format('s/upload/%s', 'image'))
                            }
                            const imageBuffer = new Buffer(response.value, 'base64')
                            let req = request.post(args, (err, res, body) => {
                                try {
                                    let result = JSON.parse(body)
                                    push.send([
                                        channel,
                                        reply.okay('success', result.resources.file)
                                    ])
                                }
                                catch (/** @type {any} */ err) {
                                    log.error('Invalid JSON in response', err.stack, body)
                                }
                            })
                            req.form().append('file', imageBuffer, {
                                filename: util.format('%s.png', options.serial),
                                contentType: 'image/png'
                            })
                        })
                        .catch(err => {
                            log.error('Failed to get screenshot', err)
                        })
                })
                // These messages bypass the shared router, whose traffic is what
                // keeps the owner's session from timing out.
                .on('message', () => group.keepalive())
                .handler())
            push.send([
                wireutil.global,
                wireutil.envelope(new wire.CapabilitiesMessage(options.serial, true, false, simulator, foldable))
            ])
            return Promise.resolve()
        }
        return Wda
    })
