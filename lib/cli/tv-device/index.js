import tvDevice from '../../units/tv-device/index.js'
import {TV_KINDS} from '../../units/tv-device/drivers/index.js'
export const command = 'tv-device'
export const describe = 'Start an LG (webOS) or Roku TV unit. The provider starts one for every such TV.'
export const builder = function(yargs) {
    return yargs
        .strict()
        .option('kind', {
            describe: 'The system of the TV.',
            choices: Object.keys(TV_KINDS),
            demand: true
        })
        .option('serial', {
            describe: 'The serial number of the TV.',
            type: 'string',
            demand: true
        })
        .option('device-host', {
            describe: 'Address of the TV.',
            type: 'string',
            demand: true
        })
        .option('provider', {
            alias: 'n',
            describe: 'Name of the provider.',
            type: 'string',
            demand: true
        })
        .option('data-dir', {
            describe: 'The folder with the keys of the TVs.',
            type: 'string',
            demand: true
        })
        .option('screen-port', {
            describe: 'Port allocated to the screen WebSocket.',
            type: 'number',
            demand: true
        })
        .option('screen-ws-url-pattern', {
            describe: 'The URL pattern to use for the screen WebSocket.',
            type: 'string',
            default: 'ws://${publicIp}:${publicPort}'
        })
        .option('public-ip', {
            describe: 'The IP or hostname to use in URLs.',
            type: 'string',
            demand: true
        })
        .option('storage-url', {
            alias: 'r',
            describe: 'The URL to the storage unit.',
            type: 'string',
            demand: true
        })
        .option('connect-push', {
            alias: 'p',
            describe: 'ZeroMQ PULL endpoint to connect to.',
            array: true,
            demand: true
        })
        .option('connect-sub', {
            alias: 's',
            describe: 'ZeroMQ PUB endpoint to connect to.',
            array: true,
            demand: true
        })
        .option('group-timeout', {
            alias: 't',
            describe: 'Timeout in seconds for automatic release of inactive devices.',
            type: 'number',
            default: 300
        })
        .option('heartbeat-interval', {
            describe: 'Send interval in milliseconds for heartbeat messages.',
            type: 'number',
            default: 10000
        })
        .option('reconnect-timeout', {
            describe: 'How long to wait for a TV that left the network, in milliseconds, before this unit ends.',
            type: 'number',
            default: 20000
        })
        .epilog('Each secret has to be given as an environment variable, so that it does not show up in ' +
            'the list of processes: SECRET is the one of this farm, and MERCURY_TV_SECRET the developer ' +
            'password or passphrase of the TV, which only installing apps and the picture of a Roku need.')
}
export const handler = function(argv) {
    if (!process.env.SECRET) {
        throw new Error('SECRET is missing; without it nobody could be allowed to see the screen')
    }
    return tvDevice({
        kind: argv.kind,
        serial: argv.serial,
        host: argv.deviceHost,
        provider: argv.provider,
        dataDir: argv.dataDir,
        secret: process.env.SECRET,
        tvSecret: process.env.MERCURY_TV_SECRET,
        // Real TVs all use the same ports; the ones in the tests do not.
        tvPorts: JSON.parse(process.env.MERCURY_TV_PORTS || '{}'),
        screenPort: argv.screenPort,
        screenWsUrlPattern: argv.screenWsUrlPattern,
        publicIp: argv.publicIp,
        storageUrl: argv.storageUrl,
        endpoints: {
            sub: argv.connectSub,
            push: argv.connectPush
        },
        groupTimeout: argv.groupTimeout * 1000,
        heartbeatInterval: argv.heartbeatInterval,
        reconnectTimeout: argv.reconnectTimeout
    })
}
