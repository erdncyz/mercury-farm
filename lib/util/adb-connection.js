import {connect} from './connection.js'

/**
 * The ADB server ends the connection after every command. For a container on a Mac, that is what makes Docker
 * Desktop ignore the port for a minute (see connection.js). A reset instead frees the port at once.
 */
export function freePortAtEnd(socket) {
    return socket.prependOnceListener('end', () => {
        // After an end from this side Linux itself leaves the port alone, and a reset is no longer possible.
        if (!socket.writableEnded) {
            socket.resetAndDestroy()
        }
    })
}

/**
 * @param {import('node:net').TcpNetConnectOpts} options
 * @returns {Promise<import('node:net').Socket>}
 */
export const connectToAdb = async options => freePortAtEnd(await connect({noDelay: true, ...options}))
