import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../../util/logger.js'
import urlformat from '../../../base-device/support/urlformat.js'
import connector, {DEVICE_TYPE} from '../../../base-device/support/connector.js'
import net from 'net'
import lifecycle from '../../../../util/lifecycle.js'
import {localIp} from '../../../../util/local-ip.js'

const ownAddress = localIp()

export const tcpProxy = (host, port, log) => {

    /**
     * Since Tizen supports only one active SDB connection, we open only one socket to it.
     * For the "tizen-device" unit to work, we need a service (local) sdb connection.
     * But since we also limit the number of external connections to 1 (to avoid unexpected problems),
     * we create a maximum of two sockets, one for the local one, the other for the external sdb client.
     *
     * @type {{device: net.Socket | null, local: net.Socket | null, external: net.Socket | null}} */
    const sockets = {
        device: null,
        local: null,
        external: null
    }

    const server = net.createServer((clientSocket) => {
        const isLocal = [ownAddress, '127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(clientSocket.remoteAddress)
        if (sockets[isLocal ? 'local' : 'external']) { // close if connection already exist
            return clientSocket.end()
        }

        clientSocket
            .setNoDelay(true)
            .setKeepAlive(true, 30_000)

        if (!sockets.device) {
            sockets.device = net.createConnection({host, port})
                .setNoDelay(true)
                .setKeepAlive(true, 30_000)
                .on('error', (err) => {
                    log.error('SDB device socket error: %s', err)
                    clientSocket.end()
                })
                .on('close', (hadError) => {
                    log.error('SDB device socket closed %s', hadError ? '[ ERROR ]' : '')
                    sockets.local?.end()
                    sockets.external?.end()
                    sockets.device = null
                })
        }

        sockets[isLocal ? 'local' : 'external'] = clientSocket


        clientSocket.pipe(sockets.device, {end: false})
        sockets.device.pipe(clientSocket, {end: false})

        log.info('New SDB connection %s', isLocal ? '[ LOCAL ]' : `[ ${clientSocket.remoteAddress} ]`)

        clientSocket
            .on('close', (hadError) => {
                log.info(
                    'SDB client socket closed %s %s',
                    isLocal ? '[ LOCAL ]' : `[ ${clientSocket.remoteAddress} ]`,
                    hadError ? '[ ERROR ]' : ''
                )
                sockets[isLocal ? 'local' : 'external'] = null
            })
            .on('error', (err) => {
                log.error('SDB client socket error: %s', err)
                clientSocket.end()
            })
    })

    return {
        server,
        sockets
    }
}

export default syrup.serial()
    .dependency(urlformat)
    .dependency(connector)
    .define((options, urlformat, connector) => {
        const log = logger.createLogger('tizen-device:plugins:sdb:connect')

        const proxy = tcpProxy(options.host, options.port, log)
        proxy.server
            .on('error', (err) => {
                log.error('SDB Proxy error: %s', err)
                lifecycle.fatal('SDB Proxy error: ' + err)
            })
            .listen(options.connectPort)

        // Without waiting for the connections: sdb holds its own open for as long as the TV is on.
        lifecycle.observe(() => {
            proxy.server.close()
        })

        const plugin = {
            url: urlformat(options.connectUrlPattern, options.connectPort),
            start: () => plugin.url,

            /**
             * Tizen does not support connecting multiple SDB clients,
             * so the local client also accesses the device through a proxy.
             * Therefore, when stopping, we do not kill the server,
             * but only close the external connection.
             * */
            stop: () => proxy.sockets.external?.end(),
        }

        return () => connector.init({
            serial: options.serial,
            deviceType: DEVICE_TYPE.TIZEN,
            handlers: plugin
        })
    })
