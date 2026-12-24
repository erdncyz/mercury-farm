import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import router from './router.js'
import wire from '../../../wire/index.js'
import dbapi from '../../../db/api.js'
import wireutil from '../../../wire/util.js'
import db from '../../../db/index.js'
import push from './push.js'
import {ConnectGetForwardUrlMessage, ConnectStartMessage, ConnectStopMessage} from '../../../wire/wire.js'

/**
 * @typedef {{
 *     serial: string
 *     deviceType: DEVICE_TYPE[string]
 *     storageUrl?: string
 *     urlWithoutAdbPort?: boolean
 *     handlers: {
 *         allowInspector?: () => boolean
 *         start: () => Promise<any> | any
 *         stop: () => Promise<any> | any
 *     }
 * }} ConnectorInitOptions
 *
 * @typedef {{
 *     started: boolean
 *     init: (opt: ConnectorInitOptions) => void
 *  }} ConnectorPlugin
 * */

export const DEVICE_TYPE = {
    ANDROID: 0,
    IOS: 1,
    TIZEN: 2
}

export default syrup.serial()
    .dependency(router)
    .dependency(push)
    .define(async(options, router, push) => {
        const log = logger.createLogger('device:support:connector')
        return /** @type {ConnectorPlugin} */ new (class {
            started = false

            /** @type {Promise<any>|null} */
            startPromise = null
            handlers
            url

            /** @param {ConnectorInitOptions} opt*/
            init({handlers, serial, storageUrl, deviceType, urlWithoutAdbPort}) {
                this.handlers = handlers
                this.serial = serial
                this.reply = wireutil.reply(serial)
                this.storageUrl = storageUrl
                this.deviceType = deviceType
                this.deviceTypeName = Object.keys(DEVICE_TYPE)[this.deviceType]
                this.urlWithoutAdbPort = urlWithoutAdbPort

                router
                    .on(ConnectStartMessage,
                        (channel, message) => this.route(channel, message, true)
                    )
                    .on(ConnectGetForwardUrlMessage,
                        (channel) => this.getUrl(channel)
                    )
                    .on(ConnectStopMessage,
                        (channel, message) => this.route(channel, message, false)
                    )
            }

            route = (channel, message, start) => {
                if (this.deviceType === DEVICE_TYPE.IOS) {
                    const inspector = message.purpose === 'inspector'
                    if (inspector && (!this.handlers.allowInspector?.() ||
                        ((this.started || this.startPromise) && this.purpose !== 'inspector'))) {
                        return push.send([channel, this.reply?.fail('Device reserved for automation')])
                    }
                    if (!inspector && message.purpose !== 'automation') {
                        return push.send([channel, this.reply?.fail('Use the automation endpoint for iOS')])
                    }
                    if (start) {
                        this.purpose = message.purpose
                    }
                }
                return start ? this.start(channel) : this.stop(channel)
            }

            getUrl = async(channel) => {
                if (this.started && this.url) {
                    push.send([
                        channel, this.reply?.okay(this.url)
                    ])
                    return
                }

                if (this.deviceType === DEVICE_TYPE.IOS) {
                    return push.send([channel, this.reply?.fail('No active automation endpoint')])
                }
                return this.start(channel)
            }

            replyStarted = (channel, url) => {
                push.send([
                    channel, this.reply?.okay(url)
                ])
                push.send([
                    channel,
                    wireutil.envelope(new wire.ConnectStartedMessage(
                        this.serial, url
                    ))
                ])
            }

            start = async(channel) => {
                let ownsStart = false
                try {
                    // Multiple read-only observers may request the connector at
                    // the same time. Reuse the existing endpoint so a new Watch
                    // session never restarts the stream for current viewers.
                    if (this.started && this.url) {
                        this.replyStarted(channel, this.url)
                        return this.url
                    }

                    if (this.startPromise) {
                        const url = await this.startPromise
                        this.replyStarted(channel, url)
                        return url
                    }

                    ownsStart = true
                    this.startPromise = (async() => {
                        let url = await this.handlers.start()

                        if (this.deviceType === DEVICE_TYPE.ANDROID) {
                            await db.connect() // TODO: remove db connect
                            const device = await dbapi.loadDeviceBySerial(this.serial)
                            if (device?.adbPort && this.storageUrl) {
                                const baseUrl = this.storageUrl.split('/')[2]?.split(':')
                                url = baseUrl[0] + ':' + device.adbPort.toString()
                            }
                            else if (!this.urlWithoutAdbPort) {
                                url = 'unavailable. Contact administrator'
                            }
                        }

                        return url
                    })()
                    this.url = await this.startPromise

                    this.replyStarted(channel, this.url)

                    this.started = true
                    log.important('Remote Connect Started for %s device "%s" at "%s"', this.deviceTypeName, this.serial, this.url)
                    return this.url
                }
                catch (/** @type {any} */e) {
                    log.error('Remote Connect for %s device "%s" failed with error: %s', this.deviceTypeName, this.serial, e)
                    // Details of the host stay in the log; an error written for users says so.
                    push.send([
                        channel,
                        this.reply?.fail(e?.forUser ? e.message : 'Unable to start remote connection')
                    ])
                }
                finally {
                    if (ownsStart) {
                        this.startPromise = null
                    }
                }
            }

            stop = async(channel) => {
                // Nobody asks for the end when the user leaves, but the farm has to hear of it.
                const listener = channel || (this.started ? wireutil.global : null)
                try {
                    this.started = false
                    await this.handlers.stop()
                    if (channel) {
                        push.send([
                            channel,
                            this.reply?.okay()
                        ])
                    }
                    if (listener) {
                        // Update DB
                        push.send([
                            listener,
                            wireutil.envelope(new wire.ConnectStoppedMessage(this.serial))
                        ])

                        log.important('Remote Connect Stopped for device "%s"', this.serial)
                    }
                }
                catch (/** @type {any} */e) {
                    log.important('Remote Connect Stopping for device "%s" failed: %s', this.serial, e)
                    if (channel) {
                        push.send([
                            channel,
                            this.reply?.fail(e?.message || e)
                        ])
                    }
                }
            }
        })()
    })
