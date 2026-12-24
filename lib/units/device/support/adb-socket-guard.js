import {AuthError, Connection, Socket, UnauthorizedError} from '@u4/adbkit'

// adbkit 5.3 returns the async connection and auth handlers from Socket._handle
// without awaiting them, so their errors skip its catch. A remote ADB client
// whose key is rejected (for example a host `adb connect` reconnecting to a
// stale endpoint) then raises an unhandled rejection that ends the whole device
// worker. Handle those errors the way adbkit intends: close only that connection.
export function guardAdbSocket(SocketClass = Socket) {
    const proto = SocketClass.prototype
    if (Object.hasOwn(proto, 'mercuryGuarded')) {
        return
    }
    const handle = proto._handle
    proto._handle = async function(packet) {
        try {
            return await handle.call(this, packet)
        }
        catch (err) {
            if (err instanceof AuthError || err instanceof UnauthorizedError) {
                this.end()
                return false
            }
            this._error(err instanceof Error ? err : new Error(String(err)))
            return false
        }
    }
    proto.mercuryGuarded = true
}

// When the ADB server does not answer, adbkit starts one. In a container, where the server is on the computer
// around it, that one would know no device and never end, and its error would hide the reason.
export function guardAdbStart(ConnectionClass = Connection) {
    const proto = /** @type {any} */ (ConnectionClass.prototype)
    if (Object.hasOwn(proto, 'mercuryGuarded')) {
        return
    }
    const {startServer} = proto
    proto.startServer = async function() {
        if (this.isLocalHost(this.options.host)) {
            await startServer.call(this)
        }
    }
    proto.mercuryGuarded = true
}

guardAdbSocket()
guardAdbStart()
