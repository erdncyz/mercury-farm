import {Readable} from 'node:stream'
import syrup from '@devicefarmer/stf-syrup'
import {WebSocketServer} from 'ws'
import {NoGroupError} from '../../../util/grouputil.js'
import {decodeUntrusted, encode} from '../../../util/jwtutil.js'
import lifecycle from '../../../util/lifecycle.js'
import logger from '../../../util/logger.js'
import {ScreenCaptureMessage} from '../../../wire/wire.js'
import group from '../../base-device/plugins/group.js'
import push from '../../base-device/support/push.js'
import router from '../../base-device/support/router.js'
import storage from '../../base-device/support/storage.js'
import {authorizeIosScreen as authorizeViewer} from '../../ios-device/plugins/screen/authorize-screen.js'
import {createAnswer} from '../support/messages.js'
import {PictureLoop} from '../support/picture-loop.js'
import tv from './tv.js'

const PING_INTERVAL_MS = 30_000
// A viewer with a slow connection skips pictures instead of falling behind.
const MAX_BUFFERED_BYTES = 512 * 1024
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])

const REASONS = {
    app: 'A Roku shows only the app that was installed from here; open it first',
    setup: 'Mercury has no developer password for this Roku; add it to its address in MERCURY_ROKUS',
    password: 'The Roku does not accept the developer password in MERCURY_ROKUS',
    developer: 'Developer mode is off on this Roku',
    standby: 'The TV is in standby',
    unsupported: 'This TV gives no pictures of its screen'
}

/** The screen of the TV as single pictures: neither LG nor Roku offer a video of it. */
export default syrup.serial()
    .dependency(tv)
    .dependency(group)
    .dependency(router)
    .dependency(push)
    .dependency(storage)
    .define((options, tv, group, router, push, storage) => {
        const log = logger.createLogger('tv-device:plugins:screen')
        const loop = new PictureLoop({tv: tv.driver, log})
        const answer = createAnswer({serial: options.serial, push, log})
        const wss = new WebSocketServer({port: options.screenPort})
        wss.on('error', error => lifecycle.fatal(`The screen cannot be served: ${error.message}`))

        const alive = new WeakSet()
        const pings = setInterval(() => wss.clients.forEach(ws => {
            if (!alive.delete(ws)) {
                ws.terminate()
                return
            }
            ws.ping()
        }), PING_INTERVAL_MS)
        lifecycle.observe(() => {
            clearInterval(pings)
            wss.close()
        })
        group.on('leave', () => wss.clients.forEach(ws => ws.close(1000, 'Device released')))

        const accept = async ws => {
            const send = message => ws.send(JSON.stringify(message), () => {})
            const deny = message => {
                send({type: 'auth_error', message})
                ws.close(1008, message)
            }
            alive.add(ws)
            ws.on('pong', () => alive.add(ws))
            ws.on('error', () => ws.terminate())

            const user = decodeUntrusted(ws.protocol.substring('access_token.'.length), options.secret)
            if (!user) {
                deny('Authentication token required')
                return
            }
            try {
                if (!await authorizeViewer({
                    group, email: user.email, startSession: null, isOpen: () => ws.readyState === ws.OPEN
                })) {
                    return
                }
            }
            catch (/** @type {any} */ error) {
                if (error instanceof NoGroupError) {
                    ws.close(1000, 'Device released')
                }
                else {
                    log.warn('A viewer was turned away: %s', error.message)
                    deny('Device used by another user')
                }
                return
            }

            send({type: 'auth_success', message: 'Authentication successful'})
            send({type: 'orientation', rotation: 0})
            const viewer = {
                show: image => {
                    if (ws.bufferedAmount < MAX_BUFFERED_BYTES) {
                        ws.send(image, () => {})
                    }
                },
                tell: state => send({type: 'tv', ...state})
            }
            ws.on('close', () => loop.delete(viewer))
            ws.on('message', data => {
                const message = data.toString()
                if (message === 'on') {
                    loop.add(viewer)
                }
                else if (message === 'off') {
                    loop.delete(viewer)
                }
            })
        }
        wss.on('connection', ws => accept(ws).catch(error => {
            log.error('A viewer could not be connected: %s', error.message)
            ws.terminate()
        }))

        router.on(ScreenCaptureMessage, channel => answer(channel, 'Taking a picture', async() => {
            const {email, name} = /** @type {{email: string, name: string}} */ (await group.get())
            const {image, missing = ''} = await tv.driver.picture()
            if (!image) {
                throw new Error(REASONS[missing] || 'The TV gave no picture')
            }
            const type = image.subarray(0, 4).equals(PNG) ? 'png' : 'jpg'
            return storage.store('image', Readable.from([image]), {
                // The storage takes nothing from strangers, so the picture comes from whoever asked for it.
                jwt: encode({payload: {email, name}, secret: options.secret}),
                filename: `${options.serial.replace(/[^\w-]/g, '_')}.${type}`,
                contentType: type === 'png' ? 'image/png' : 'image/jpeg',
                knownLength: image.length
            })
        }))

        return {hurry: () => loop.hurry()}
    })
