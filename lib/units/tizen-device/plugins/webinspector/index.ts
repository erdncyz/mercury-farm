import {randomBytes} from 'crypto'
import {once} from 'events'
import push from '../../../base-device/support/push.js'
import router from '../../../base-device/support/router.js'
import cdp, {CDPClient} from '../cdp/index.js'
import wireutil from '../../../../wire/util.js'
import logger from '../../../../util/logger.js'

import syrup from '@devicefarmer/stf-syrup'
import {WebSocketServer} from 'ws'
import _ from 'lodash'
import urlformat from '../../../base-device/support/urlformat.js'
import MyReplicator from './Replicator.js'
import * as transform from './transform/index.js'
import {GetAppAsset, GetAppAssetsList, GetAppHTML, GetAppInspectServerUrl} from "../../../../wire/wire.js";

const replicator = new MyReplicator()
replicator.addTransforms(Object.values(transform))

// Lines kept for a page that connects later, so that it also shows what the app printed while it started.
const KEPT_LINES = 500

// More properties of one object than this are not worth the wait on a TV.
const SHOWN_PROPERTIES = 100

// Printed by our own observer when the page of the TV app changes; not meant for the user.
const MUTATION = '--mut--'

const OBSERVE_PAGE = `(() => {
    if (window.__mercuryObserver) return
    window.__mercuryObserver = new MutationObserver(() => console.log('${MUTATION}'))
    window.__mercuryObserver.observe(document, {attributes: true, childList: true, subtree: true})
})()`

/** console-feed's names for the console methods; the rest are shown as a plain log. */
const CONSOLE_METHODS: Record<string, string> = {
    warning: 'warn',
    error: 'error',
    assert: 'error',
    info: 'info',
    debug: 'debug'
}

/** A value of the TV app as the console shows it: primitives as they are, plain objects and lists from their preview. */
export const shownValue = (remote: any): unknown => {
    if (remote.unserializableValue) {
        const text: string = remote.unserializableValue // NaN, Infinity, -0, 12n
        return text.endsWith('n') ? BigInt(text.slice(0, -1)) : Number(text)
    }
    if (remote.type === 'undefined') {
        return undefined
    }
    if ('value' in remote) {
        return remote.value
    }

    const {preview, subtype} = remote
    if (preview && !preview.overflow && (!subtype || subtype === 'array')) {
        const values = preview.properties.map((property: any) => [property.name, previewValue(property)])
        return subtype === 'array' ? values.map(([, value]: any) => value) : Object.fromEntries(values)
    }
    return remote.description || remote.type
}

/** Previews carry every value as text. */
const previewValue = ({type, subtype, value}: any): unknown => {
    switch (type) {
    case 'number':
        return Number(value)
    case 'boolean':
        return value === 'true'
    case 'undefined':
        return undefined
    default:
        return subtype === 'null' ? null : value || type
    }
}

/**
 * An object of the TV app as the console shows it: its own properties, and what those hold from their previews.
 * Asked for each time, because previews stop at five properties and the first lines of an app come without one.
 */
export const shownObject = async({Runtime}: any, remote: any): Promise<unknown> => {
    const {type, subtype, objectId} = remote
    if (type !== 'object' || !objectId || (subtype && subtype !== 'array')) {
        return shownValue(remote)
    }
    try {
        const {result} = await Runtime.getProperties({objectId, ownProperties: true, generatePreview: true})
        const own = result
            .filter(({enumerable, value}: any) => enumerable && value)
            .slice(0, SHOWN_PROPERTIES)
            .map(({name, value}: any) => [name, shownValue(value)])
        return subtype === 'array' ? own.map(([, value]: any) => value) : Object.fromEntries(own)
    }
    catch {
        return shownValue(remote) // the app has moved on to another page
    }
    finally {
        // The TV keeps every object it has told us about.
        Runtime.releaseObject({objectId}).catch(() => {})
    }
}

interface Address {
    host: string
    port: number
}

export default syrup.serial()
    .dependency(push)
    .dependency(router)
    .dependency(cdp)
    .dependency(urlformat)
    .define((options: any, push: any, router: any, cdp: CDPClient, urlformat: any) => {
        const log = logger.createLogger('tizen-device:plugins:webinspector')
        const reply = wireutil.reply(options.serial)

        const success = (channel: string, body: any) =>
            push.send([channel, reply.okay('success', body)])
        const answer = (channel: string, work: Promise<any>) =>
            work.then(body => success(channel, body)).catch((err: any) => {
                log.warn(err?.message || err)
                push.send([channel, reply.fail(err?.message || String(err))])
            })

        let server: WebSocketServer | null = null
        // Whoever has it can read and script the app, so it is told only to the user of the device.
        let token = ''
        let lines: string[] = []
        // The app these lines belong to.
        let followed: any = null

        const broadcast = (message: string) =>
            server?.clients.forEach(client => client.send(message, () => {}))

        const print = (line: string) => {
            lines = [...lines.slice(1 - KEPT_LINES), line]
            broadcast(line)
        }

        const consoleLine = (method: string, values: unknown[], timestamp: number = Date.now()) => replicator.encode({
            method,
            timestamp: new Date(timestamp).toISOString(),
            data: values
        })

        const sendHTML = async(send: (message: string) => void = broadcast) => {
            try {
                send(JSON.stringify({htmlUpdate: await cdp.getHTML()}))
            }
            catch (err: any) {
                log.warn('Could not read the page of the app: %s', err?.message || err)
            }
        }
        // An app that never stops changing still gets a new picture of its page every second.
        const pageChanged = _.debounce(() => sendHTML(), 200, {maxWait: 1000})

        const runScript = async(expression: string) => {
            try {
                const {client} = cdp
                const {result, exceptionDetails} = await client.Runtime.evaluate({expression})
                return consoleLine(exceptionDetails ? 'error' : 'result', [await shownObject(client, result)])
            }
            catch (err: any) {
                return consoleLine('error', [err?.message || String(err)])
            }
        }

        const observe = ({Runtime}: any) => Runtime.evaluate({expression: OBSERVE_PAGE})
            .catch((err: any) => log.warn('Changes of the page are not followed: %s', err?.message || err))

        const follow = (client: any) => {
            followed = client
            lines = []

            // One after the other, so that the lines keep their order while objects are asked for.
            let printed: Promise<void> = Promise.resolve()
            const show = (method: string, args: any[], timestamp: number) => {
                printed = printed.then(async() => {
                    const values = await Promise.all(args.map(arg => shownObject(client, arg)))
                    if (followed === client) {
                        print(consoleLine(method, values, timestamp))
                    }
                })
            }

            client.Runtime.on('consoleAPICalled', ({type, args, timestamp}: any) => {
                if (args[0]?.value === MUTATION) {
                    pageChanged()
                    return
                }
                show(CONSOLE_METHODS[type] || 'log', args, timestamp)
            })
            client.Runtime.on('exceptionThrown', ({exceptionDetails: {exception, text}, timestamp}: any) =>
                show('error', [{value: exception?.description || text}], timestamp)
            )
            // Not by us: someone closed the app on the TV, or it crashed.
            client.on('disconnect', () => {
                if (followed === client) {
                    print(consoleLine('warn', ['The app was closed on the TV']))
                }
            })
            // Every page the app moves to needs its own observer.
            client.Page.on('loadEventFired', () => {
                observe(client)
                pageChanged()
            })
        }

        const openServer = async() => {
            token = randomBytes(24).toString('base64url')
            const opened = new WebSocketServer({
                port: options.publicPort,
                verifyClient: ({req}: any) =>
                    !!token && new URLSearchParams(req.url.split('?')[1]).get('token') === token
            })
            await once(opened, 'listening')

            opened.on('error', err => log.error('Inspect server: %s', err.message))
            opened.on('connection', (ws, req) => {
                log.info('New Inspect Server connection [%s]', req.socket.remoteAddress)
                ws.on('error', err => log.warn('Inspect Server connection: %s', err.message))
                ws.on('close', () => log.info('Inspect Server connection closed [%s]', req.socket.remoteAddress))
                ws.on('message', async(script) => ws.send(await runScript(script.toString()), () => {}))
                lines.forEach(line => ws.send(line, () => {}))
                sendHTML(message => ws.send(message, () => {}))
            })
            server = opened
        }

        const wsUrl = urlformat(options.updWsUrlPattern, options.publicPort)
        const needApp = async() => {
            if (!plugin.isConnected) {
                throw new Error('No application is open for inspection')
            }
        }

        router
            // TODO: Create download endpoint
            .on(GetAppAsset, (channel: string, message: any) => answer(channel, needApp()
                .then(() => cdp.getAssetsList())
                .then(({frameId}) => cdp.getAsset(frameId, message.url))
            ))

            .on(GetAppAssetsList, (channel: string) => answer(channel, needApp()
                .then(() => cdp.getAssetsList())
            ))

            .on(GetAppHTML, (channel: string) => answer(channel, needApp()
                .then(() => cdp.getHTML())
                .then(content => ({content, base64Encoded: false}))
            ))

            .on(GetAppInspectServerUrl, (channel: string) => answer(channel, needApp()
                .then(() => `${wsUrl}${wsUrl.includes('?') ? '&' : '?'}token=${token}`)
            ))

        const plugin = {

            /** Follows the app that was just opened; the pages already connected keep their connection. */
            start: async(addresses: Address[]) => {
                plugin.detach()
                await cdp.connect(addresses, follow)
                await observe(cdp.client)

                if (!server) {
                    await openServer()
                }
                pageChanged()
            },

            /** The app was closed; the page can open another one. */
            detach: () => {
                pageChanged.cancel()
                cdp.close()
                followed = null
                lines = []
            },

            /** The user left: nobody may keep reading what the next one does. */
            stop: () => {
                plugin.detach()
                server?.clients.forEach(client => client.terminate())
                server?.close()
                server = null
                token = ''
            },

            get isConnected() {
                return !!cdp._client
            }
        }

        return plugin
    })
