import syrup from '@devicefarmer/stf-syrup'
import {execFile} from 'child_process'
import {promisify} from 'util'
import sdb from './sdb/index.js'
import router from '../../base-device/support/router.js'
import wireutil from '../../../wire/util.js'
import push from '../../base-device/support/push.js'
import {readTvInfo} from './util/tv-info.js'
import {
    CapabilitiesMessage,
    DeviceDisplayMessage,
    DeviceIdentityMessage,
    DevicePhoneMessage,
    ProbeMessage
} from '../../../wire/wire.js'

/** Two numbers as in "1920x1080" or "1920,1080". */
const parseSize = (text = '') => {
    const [, width, height] = /^\s*(\d+)\s*[x,]\s*(\d+)/i.exec(text) || []
    return Number(width) && Number(height) ? {width: Number(width), height: Number(height)} : null
}

const readMacAddress = host => promisify(execFile)('arp', ['-n', host], {timeout: 3000})
    .then(({stdout}) => /\b[0-9a-f]{1,2}(:[0-9a-f]{1,2}){5}\b/i.exec(stdout)?.[0] || '')
    .catch(() => '')

export default syrup.serial()
    .dependency(push)
    .dependency(router)
    .dependency(sdb)
    .define((options, push, router, sdb) => {
        const identity = {
            manufacturer: 'Samsung',
            model: '',
            marketName: '',
            version: '',
            abi: '',
            macAddress: '',
            width: 1920,
            height: 1080,

            collect: async() => {
                const info = await readTvInfo(options.host)
                // Only emulators and engineering TVs have a shell to ask.
                const ask = command => sdb.shell(command, {timeout: 5000}).catch(() => '')

                const model = info.modelName || sdb.name || 'TV'
                const size = parseSize(info.resolution) ||
                    parseSize(await ask('cat /sys/class/graphics/fb0/virtual_size'))

                Object.assign(identity, {
                    model,
                    marketName: /samsung/i.test(model) ? model : `Samsung ${model}`,
                    version: sdb.capabilities.platform_version ||
                        /VERSION\s*=\s*([\d.]+)/.exec(await ask('cat /etc/tizen-release'))?.[1] || '',
                    abi: sdb.capabilities.cpu_arch || '',
                    macAddress: await readMacAddress(options.host) || info.wifiMac || '',
                    ...size
                })

                router.on(ProbeMessage, () => {
                    push.send([
                        wireutil.global,
                        wireutil.pack(DeviceIdentityMessage, {
                            serial: options.serial,
                            platform: 'Tizen',
                            manufacturer: identity.manufacturer,
                            model: identity.model,
                            version: identity.version,
                            abi: identity.abi,
                            sdk: '',
                            display: DeviceDisplayMessage.create({
                                id: 0,
                                width: identity.width,
                                height: identity.height,
                                rotation: 0,
                                xdpi: 0,
                                ydpi: 0,
                                fps: 0,
                                density: 0,
                                secure: false,
                                url: ''
                            }),
                            phone: DevicePhoneMessage.create({}),
                            marketName: identity.marketName,
                            macAddress: identity.macAddress
                        })
                    ])
                    push.send([
                        wireutil.global,
                        wireutil.pack(CapabilitiesMessage, {
                            serial: options.serial,
                            hasTouch: false,
                            hasCursor: false,
                            tv: true
                        })
                    ])
                })
            }
        }
        return identity
    })
