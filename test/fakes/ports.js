import {randomInt} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:net'

/**
 * A port for something that starts a little later. The system takes the port of `listen(0)` from the range that
 * outgoing connections use as well, so another test may have it by then. No system does that below 32768.
 */
export const freePort = async() => {
    for (;;) {
        const port = randomInt(10_000, 30_000)
        try {
            // Either can be free while the other is taken. Docker holds the ports of a running Mercury for all addresses.
            for (const host of [undefined, '127.0.0.1']) {
                const server = createServer().listen(port, host)
                await once(server, 'listening')
                server.close()
                await once(server, 'close')
            }
            return port
        }
        catch {
            // Somebody uses this one.
        }
    }
}
