import {setTimeout as sleep} from 'timers/promises'
import syrup from '@devicefarmer/stf-syrup'
import CDP from 'chrome-remote-interface'

const ATTACH_TIMEOUT = 20_000
const ATTACH_PAUSE = 500
const ANSWER_TIMEOUT = 3000

/**
 * @template T
 * @param {Promise<T>} promise
 * @returns {Promise<T>}
 */
const inTime = (promise) => {
    const limit = new AbortController()
    return Promise.race([
        promise,
        sleep(ANSWER_TIMEOUT, undefined, {signal: limit.signal}).then(() => {
            throw new Error('its debug port does not answer')
        })
    ]).finally(() => limit.abort())
}

export class CDPClient {

    /** @type {CDP.Client | undefined} */
    _client

    get client() {
        if (!this._client) {
            throw new Error('No application is open for inspection')
        }
        return this._client
    }

    /**
     * Attaches to the app that was just opened. Its page needs a moment to come up, and not every TV
     * opens the debug port to the network, so the addresses are tried in turn.
     * @param {{host: string, port: number}[]} addresses
     * @param {(client: CDP.Client) => void} [follow] listens to the app before it reports anything
     */
    connect = async(addresses, follow, timeout = ATTACH_TIMEOUT) => {
        const deadline = Date.now() + timeout

        /** @type {any} */
        let problem

        do {
            for (const address of addresses) {
                try {
                    await this.attach(address, follow)
                    return
                }
                catch (err) {
                    problem = err
                }
            }
            await sleep(ATTACH_PAUSE)
        } while (Date.now() < deadline)

        throw new Error(`The app opened, but it cannot be inspected: ${problem?.message}`)
    }

    /** @type {(address: {host: string, port: number}, follow?: (client: CDP.Client) => void) => Promise<void>} */
    attach = async({host, port}, follow) => {
        // eslint-disable-next-line new-cap
        const targets = await inTime(CDP.List({host, port}))
        const page = targets.find(target => target.type === 'page') || targets[0]
        if (!page?.id) {
            throw new Error('it shows no page')
        }

        /**
         * @type {CDP.Protocol}
         * @ts-ignore */
        const {default: protocol} = await import('./protocol.json', {with: {type: 'json'}})

        // eslint-disable-next-line new-cap
        const client = await inTime(CDP({target: `ws://${host}:${port}/devtools/page/${page.id}`, protocol}))
        client.on('disconnect', () => {
            if (this._client === client) {
                delete this._client
            }
        })
        follow?.(client)
        try {
            await inTime(Promise.all([
                client.Page.enable(),
                client.DOM.enable(),
                client.Runtime.enable()
            ]))
        }
        catch (err) {
            client.close().catch(() => {})
            throw err
        }
        this._client = client
    }

    getHTML = async() => {
        const {root: {nodeId}} = await this.client.DOM.getDocument()
        return (
            await this.client.DOM.getOuterHTML({nodeId})
        ).outerHTML
    }

    getAssetsList = async() => {
        const list = await this.client.Page.getResourceTree()
        return {
            frameId: list.frameTree.frame.id,
            assets: list.frameTree.resources
        }
    }

    getAsset = async(frameId, url) => {
        return await this.client.Page.getResourceContent({frameId, url})
    }

    // Not awaited: a TV that is gone would answer only after the socket's own timeout.
    close = () => {
        this._client?.close().catch(() => {})
        delete this._client
    }
}
export default syrup.serial()
    .define(() => new CDPClient())
