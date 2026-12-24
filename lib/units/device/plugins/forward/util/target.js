import {lookup} from 'node:dns/promises'
import {existsSync} from 'node:fs'
import net from 'node:net'
import {networkInterfaces} from 'node:os'

/** What the websocket unit sends for the "localhost" of somebody who sits at the computer Mercury runs on. */
const OWN_COMPUTER = ['127.0.0.1', '::1']

/** The computer around a Docker container. Its database and ADB server listen there for Mercury alone. */
const HOST_NAMES = ['host.docker.internal', 'gateway.docker.internal']

/**
 * The addresses of Mercury's own services. Everybody who uses a device chooses where its ports lead, but the
 * database and the ADB server ask nobody who reaches them for a password.
 */
export const ownServices = async({
    inContainer = existsSync('/.dockerenv'), interfaces = networkInterfaces(), resolve = lookup
} = {}) => {
    const list = new net.BlockList()
    list.addSubnet('0.0.0.0', 8)
    list.addSubnet('127.0.0.0', 8)
    list.addAddress('::', 'ipv6')
    list.addAddress('::1', 'ipv6')
    // Cloud machines hand out their credentials here.
    list.addSubnet('169.254.0.0', 16)

    if (inContainer) {
        for (const {address, cidr} of /** @type {any[]} */ (Object.values(interfaces).flat())) {
            list.addSubnet(address, Number(cidr.split('/')[1]), net.isIPv6(address) ? 'ipv6' : 'ipv4')
        }
        const hosts = await Promise.all(HOST_NAMES.map(name => resolve(name, {all: true}).catch(() => [])))
        for (const {address} of hosts.flat()) {
            list.addAddress(address, net.isIPv6(address) ? 'ipv6' : 'ipv4')
        }
    }
    return list
}

let own

/** The options for net.connect to reach the target of a forwarded port. */
export default async({targetHost: host, targetPort: port}) => {
    if (OWN_COMPUTER.includes(host)) {
        return {host, port}
    }
    // Every new connection checks the address that a name leads to at that moment.
    own ??= ownServices()
    return {host, port, blockList: await own}
}
