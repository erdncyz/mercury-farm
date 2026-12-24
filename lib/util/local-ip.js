import {networkInterfaces} from 'node:os'

/** The address at which other machines most likely reach this one. */
export const localIp = () => Object.values(networkInterfaces()).flat()
    .find(network => network?.family === 'IPv4' && !network.internal)?.address
