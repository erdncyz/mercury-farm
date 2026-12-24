import {createServer} from 'node:net'

/**
 * Speaks enough of the ADB server protocol for the tests: lists `devices`, and `connect` decides the
 * answer to host:connect. It may take its time, like ADB does for a TV that is off. The list is sent
 * when `beforeList` is done. The devices in `hanging` do not answer, and as with the real server, a connection
 * that leads to such a device is lost for everything else.
 */
export const startFakeAdb = async({
    devices = new Map(), connect = async() => 'failed to connect', beforeList = async() => {}
} = {}) => {
    const commands = []
    const hanging = new Set()
    const reply = text => `OKAY${Buffer.byteLength(text).toString(16).padStart(4, '0')}${text}`
    const sockets = new Set()
    const server = createServer(socket => {
        let buffer = ''
        let device
        let isLost = false
        sockets.add(socket)
        socket.on('error', () => {})
        socket.on('close', () => sockets.delete(socket))
        socket.on('data', async data => {
            buffer += isLost ? '' : data.toString('latin1')
            while (buffer.length >= 4 && buffer.length >= 4 + parseInt(buffer.slice(0, 4), 16)) {
                const end = 4 + parseInt(buffer.slice(0, 4), 16)
                const command = buffer.slice(4, end)
                buffer = buffer.slice(end)
                commands.push(command)
                if (command === 'host:devices') {
                    await beforeList()
                    socket.write(reply([...devices].map(([serial, state]) => `${serial}\t${state}\n`).join('')))
                }
                else if (command.startsWith('host:connect:')) {
                    socket.end(reply(await connect(command.slice('host:connect:'.length))))
                }
                else if (command.startsWith('host:disconnect:')) {
                    devices.delete(command.slice('host:disconnect:'.length))
                    socket.end(reply('disconnected'))
                }
                else if (command.startsWith('host:transport:')) {
                    device = command.slice('host:transport:'.length)
                    socket.write('OKAY')
                }
                else if (command.startsWith('shell:') && hanging.has(device)) {
                    isLost = true
                }
                else if (command.startsWith('shell:')) {
                    socket.end('OKAY1\n')
                }
                else {
                    socket.end('FAIL0007unknown')
                }
            }
        })
    })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    return {
        commands, devices, hanging, host: '127.0.0.1', port: server.address().port,
        close: () => new Promise(resolve => {
            sockets.forEach(socket => socket.destroy())
            server.close(resolve)
        })
    }
}
