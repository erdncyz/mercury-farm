import syrup from '@devicefarmer/stf-syrup'
import logger from '../../util/logger.js'
import lifecycle from '../../util/lifecycle.js'
import logger$0 from '../base-device/support/logger.js'
import heartbeat from '../base-device/plugins/heartbeat.js'
import solo from '../base-device/plugins/solo.js'
import info from './plugins/info/index.js'
import native from './plugins/native/index.js'
import {Idb} from './plugins/native/idb.js'
import {FastInput, deviceInfo as details} from './plugins/native/fast-input.js'
import push from '../base-device/support/push.js'
import sub from '../base-device/support/sub.js'
import group from '../base-device/plugins/group.js'
import storage from '../base-device/support/storage.js'
import devicelog from './plugins/devicelog.js'
import stream from './plugins/screen/stream.js'
import install from './plugins/install.js'
import reboot from './plugins/reboot.js'
import clipboard from './plugins/clipboard.js'
import filesystem from './plugins/filesystem.js'
import simulator from './plugins/simulator.js'
import * as iosutil from './plugins/util/iosutil.js'
import {parseSimulatorList} from './plugins/util/simulator.js'
import {execFileSync} from 'child_process'
import connect from './plugins/wda/connect.js'
import wda from './plugins/wda/index.js'
import WDAService from './plugins/wda/WDAService.js'
import {usesWdaManualControl} from './plugins/wda/manual.js'
import wdaStream from './plugins/screen/wda-stream.js'

const runCommand = (cmd, args) => {
    try {
        return execFileSync(cmd, args, {timeout: 5000}).toString().trim()
    }
    catch (err) {
        return null
    }
}

const readIdeviceInfo = (serial) => {
    const productType = runCommand('ideviceinfo', ['-u', serial, '-k', 'ProductType'])
    const productVersion = runCommand('ideviceinfo', ['-u', serial, '-k', 'ProductVersion'])
    const deviceName = runCommand('ideviceinfo', ['-u', serial, '-k', 'DeviceName'])
    const architecture = runCommand('ideviceinfo', ['-u', serial, '-k', 'CPUArchitecture']) || 'arm64'

    if (!productType && !productVersion && !deviceName) {
        return null
    }

    return {
        name: deviceName || serial,
        os_version: `iOS ${productVersion || '0.0'}`,
        architecture,
        extended: {
            device: {
                ProductType: productType || null
            }
        }
    }
}

const readPymobiledeviceInfo = (serial) => {
    const raw = runCommand('pymobiledevice3', ['lockdown', 'info', '--udid', serial, '--json'])
    if (!raw) {
        return null
    }
    try {
        const parsed = JSON.parse(raw)
        const productType = parsed.ProductType || null
        const productVersion = parsed.ProductVersion || '0.0'
        const deviceName = parsed.DeviceName || serial
        const architecture = parsed.CPUArchitecture || 'arm64'
        return {
            name: deviceName,
            os_version: `iOS ${productVersion}`,
            architecture,
            extended: {
                device: {
                    ProductType: productType
                }
            }
        }
    }
    catch (err) {
        return null
    }
}

const readSimulatorInfo = (serial) => {
    const raw = runCommand('xcrun', ['simctl', 'list', 'devices', '-j'])
    const sim = raw ? parseSimulatorList(raw).find(device => device.udid === serial) : null
    return sim && {
        name: sim.name,
        os_version: `iOS ${sim.version}`,
        architecture: 'arm64',
        foldable: sim.foldable,
        extended: {device: {}}
    }
}

const resolveIosDeviceInfo = async(options, log) => {
    let deviceInfo = {name: options.serial, os_version: 'iOS 0.0', architecture: 'arm64', extended: {device: {}}}
    let source = 'fallback'

    const simulatorInfo = options.isSimulator ? readSimulatorInfo(options.serial) : null
    if (simulatorInfo) {
        deviceInfo = simulatorInfo
        source = 'simctl'
        options.foldable = simulatorInfo.foldable
    }
    else if (!options.isSimulator) {
        try {
            const {hardwareProperties: hardware, deviceProperties: device} = await details(options.serial, 'details')
            deviceInfo = {
                name: hardware.marketingName || device.name,
                os_version: 'iOS ' + device.osVersionNumber,
                architecture: hardware.cpuType?.name || 'arm64',
                extended: {device: {ProductType: hardware.productType}}
            }
            source = 'devicectl'
        }
        catch {
            const fallback = readIdeviceInfo(options.serial) || readPymobiledeviceInfo(options.serial)
            if (fallback) {
                deviceInfo = fallback
            }
        }
    }

    const productType = deviceInfo?.extended?.device?.ProductType
    const mappedModelName = productType ? iosutil.getModelName(productType) : null

    if (!options.isSimulator) {
        options.deviceName = mappedModelName || deviceInfo.name || options.deviceName || `iOS Device ${options.serial.substring(0, 8)}`
    }
    else {
        options.deviceName = `${deviceInfo.name || options.serial} (Simulator)`
    }

    log.info('Resolved iOS device info source: %s, name: %s, productType: %s, os: %s',
        source,
        options.deviceName,
        productType || '-',
        deviceInfo.os_version || '-'
    )

    return deviceInfo
}

const startWdaWorker = async(options) => {
    options.manualWda = true
    const wdaService = new WDAService(options.wdaPath)
    try {
        await wdaService.start(options.serial)
    }
    catch (err) {
        await wdaService.cleanup(options.serial)
        lifecycle.fatal(err instanceof Error ? err : String(err))
    }
    options.restartWda = () => wdaService.restart(options.serial)
    // The WDA client registers options.onUnexpectedWdaExit once it is running.
    wdaService.onUnexpectedExit = (udid, exit) => {
        if (!lifecycle.ending) {
            options.onUnexpectedWdaExit?.(exit)
        }
    }

    return syrup.serial()
        .dependency(heartbeat)
        .dependency(solo)
        .dependency(info)
        .dependency(wda)
        .dependency(connect)
        .dependency(push)
        .dependency(sub)
        .dependency(group)
        .dependency(storage)
        .dependency(devicelog)
        .dependency(wdaStream)
        .dependency(install)
        .dependency(reboot)
        .dependency(clipboard)
        .dependency(filesystem)
        .define(async(options, heartbeat, solo, info, wda, connect, push, sub, group) => {
            try {
                await info.init()
                await wda.connect()
                solo.poke(group, info.reportSize)
                connect()

                if (process.send) {
                    process.send('ready')
                }
            }
            catch (err) {
                lifecycle.fatal(err instanceof Error ? err : String(err))
            }
        })
        .consume(options)
}

export default (async(/** @type {{ serial: any; } & any} */ options) => {
    return syrup.serial()
        .dependency(logger$0)
        .define(async function(options) {
            const log = logger.createLogger('ios-device')
            log.info('Preparing native iOS worker')

            options.deviceInfo = await resolveIosDeviceInfo(options, log)
            options.nativeDevice = options.isSimulator ? new Idb(options.serial) : new FastInput(options.serial)
            lifecycle.observe(() => options.nativeDevice.close())

            if (usesWdaManualControl(options)) {
                log.info('%s has no native screen stream; using WDA for manual control', options.deviceInfo.os_version)
                return startWdaWorker(options)
            }

            return syrup.serial()
                .dependency(heartbeat)
                .dependency(solo)
                .dependency(info)
                .dependency(native)
                .dependency(connect)
                .dependency(push)
                .dependency(sub)
                .dependency(group)
                .dependency(storage)
                .dependency(devicelog)
                .dependency(stream)
                .dependency(install)
                .dependency(reboot)
                .dependency(clipboard)
                .dependency(filesystem)
                .dependency(simulator)
                .define(async(options, heartbeat, solo, info, native, connect, push, sub, group) => {

                    try {
                        await info.init()

                        solo.poke(group, info.reportSize)
                        connect()

                        if (process.send) {
                            process.send('ready')
                        }
                    }
                    catch (err) {
                        lifecycle.fatal(err instanceof Error ? err : String(err))
                    }
                })
                .consume(options)
        })
        .consume(options)
        .catch((err) => {
            lifecycle.fatal(err instanceof Error ? err : String(err))
        })
})
