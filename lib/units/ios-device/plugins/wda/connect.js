import http from 'node:http'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../../util/logger.js'
import automation from './automation.js'
import httpProxy from 'http-proxy'
import urlformat from '../../../base-device/support/urlformat.js'
import connector, {DEVICE_TYPE} from '../../../base-device/support/connector.js'
import group from '../../../base-device/plugins/group.js'

const log = logger.createLogger('ios-device:plugins:wda:connect')

export function createWdaProxy(target, keepalive, timeoutMs = 120000) {
    const proxy = httpProxy.createProxyServer({target})
    proxy.on('proxyReq', (upstream, req, res) => {
        upstream.setTimeout(timeoutMs, () => {
            upstream.destroy(Object.assign(new Error('WebDriverAgent timed out'), {code: 'ETIMEDOUT'}))
        })
        res.once('close', () => {
            if (!res.writableEnded) {
                upstream.destroy()
            }
        })
    })
    proxy.on('proxyRes', (response, req, res) => {
        response.once('aborted', () => res.destroy())
    })
    return http.createServer((req, res) => {
        // Appium requests bypass the device channel but still count as activity.
        keepalive()
        proxy.web(req, res, {}, err => {
            if (res.destroyed || res.writableEnded) {
                return
            }
            log.warn('WDA proxy request failed: %s', err.message)
            if (res.headersSent) {
                res.destroy()
                return
            }
            const timedOut = 'code' in err && err.code === 'ETIMEDOUT'
            res.writeHead(timedOut ? 504 : 502, {'content-type': 'application/json'})
            res.end(JSON.stringify({value: {
                error: timedOut ? 'timeout' : 'unknown error',
                message: timedOut ? 'WebDriverAgent timed out' : 'WebDriverAgent connection failed',
                stacktrace: ''
            }}))
        })
    })
}

export default syrup.serial()
    .dependency(automation)
    .dependency(urlformat)
    .dependency(connector)
    .dependency(group)
    .define((options, runner, urlformat, connector, group) => {
        let server = null
        let generation = 0
        const url = urlformat(options.connectUrlPattern, options.connectPort)
        const plugin = {
            url,
            allowInspector: () => !group.isAutomation(),
            start: async() => {
                const current = generation
                try {
                    await runner.start?.()
                    if (generation !== current) {
                        throw new Error('WDA connection cancelled')
                    }
                    const response = await fetch(`${runner.baseUrl}/status`, {signal: AbortSignal.timeout(5000)})
                    const status = await response.json()
                    if (!response.ok || !status?.value || status.value.error || status.value.ready === false) {
                        throw new Error('WebDriverAgent is not ready')
                    }
                    if (generation !== current) {
                        throw new Error('WDA connection cancelled')
                    }
                    const listener = createWdaProxy(runner.baseUrl, () => group.keepalive())
                    await new Promise((resolve, reject) => {
                        listener.once('error', reject)
                        listener.listen(options.connectPort, () => {
                            listener.removeListener('error', reject)
                            resolve(url)
                        })
                    })
                    if (generation !== current) {
                        listener.close()
                        throw new Error('WDA connection cancelled')
                    }
                    server = listener
                    return url
                }
                catch (error) {
                    if (current === generation) {
                        await runner.stop?.()
                    }
                    throw error
                }
            },
            stop: async() => {
                generation += 1
                const listener = server
                server = null
                if (listener) {
                    listener.close()
                    listener.closeAllConnections()
                }
                await runner.stop?.()
            }
        }

        runner.onExit = () => connector.stop()
        group.on('leave', () => {
            if (server || connector.startPromise) {
                return connector.stop()
            }
        })
        return () => connector.init({
            serial: options.serial,
            deviceType: DEVICE_TYPE.IOS,
            handlers: plugin
        })
    })
