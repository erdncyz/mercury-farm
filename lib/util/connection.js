import net from 'node:net'
import {setTimeout as sleep} from 'node:timers/promises'

/**
 * Opens a connection, and another one beside it for every second without an answer.
 *
 * In a container on a Mac, everything outside is behind the network of Docker Desktop. That network ignores a
 * port for a minute after the other side ended a connection from it. Linux soon takes the same port again, and
 * the new connection hangs. The next one gets another port.
 *
 * @template T
 * @param {() => Promise<T>} open
 * @param {(late: T) => unknown} close gets the connections that were made after the first one
 * @returns {Promise<T>}
 */
export async function openFirst(open, close, {patience = 1000, most = 5} = {}) {
    const attempts = []
    let first
    try {
        while (!first) {
            attempts.push(open())
            first = await Promise.race(
                attempts.length < most ? [...attempts, sleep(patience, null, {ref: false})] : attempts
            )
        }
        return first
    }
    finally {
        attempts.forEach(attempt => attempt.then(late => late === first || close(late), () => {}))
    }
}

/**
 * net.connect that waits for the connection and does not hang.
 *
 * @param {net.TcpNetConnectOpts} options
 * @returns {Promise<net.Socket>}
 */
export const connect = options => openFirst(
    () => new Promise((resolve, reject) => {
        const socket = net.connect(options, () => {
            socket.off('error', reject)
            resolve(socket)
        })
        socket.once('error', reject)
    }),
    late => late.destroy()
)
