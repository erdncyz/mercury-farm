import syrup from '@devicefarmer/stf-syrup'
import logger from '../../util/logger.js'
import lifecycle from '../../util/lifecycle.js'
import logger$0 from '../base-device/support/logger.js'
import heartbeat from '../base-device/plugins/heartbeat.js'
import solo from '../base-device/plugins/solo.js'
import info, {deviceTypeOf} from './plugins/info/index.js'
import native from './plugins/native/index.js'
import {createDevice} from './plugins/device.js'
import {deviceInfo as details} from './plugins/native/fast-input.js'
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
import {findSimulator, waitForBoot} from './plugins/util/simulator.js'
import {describeDevice, isTvOs, listDevices, osNameOf} from './plugins/util/apple-tv.js'
import {execFileSync} from 'child_process'
import {setTimeout as delay} from 'timers/promises'
import connect from './plugins/wda/connect.js'
import wda from './plugins/wda/index.js'
import {createWdaService} from './plugins/wda/automation.js'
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

const describeInfo = ({name, version, architecture, productType}) => ({
    name,
    os_version: `${osNameOf(productType)} ${version || '0.0'}`,
    architecture: architecture || 'arm64',
    extended: {device: {ProductType: productType || null}}
})

const readDevicectlInfo = device => {
    if (!device?.productType) {
        throw new Error('devicectl does not know this device')
    }
    return describeInfo({...device, name: device.marketingName || device.name, version: device.osVersion})
}

const readIdeviceInfo = (serial) => {
    const productType = runCommand('ideviceinfo', ['-u', serial, '-k', 'ProductType'])
    const productVersion = runCommand('ideviceinfo', ['-u', serial, '-k', 'ProductVersion'])
    const deviceName = runCommand('ideviceinfo', ['-u', serial, '-k', 'DeviceName'])
    const architecture = runCommand('ideviceinfo', ['-u', serial, '-k', 'CPUArchitecture'])

    if (!productType && !productVersion && !deviceName) {
        return null
    }

    return describeInfo({name: deviceName || serial, version: productVersion, architecture, productType})
}

const readPymobiledeviceInfo = (serial) => {
    const raw = runCommand('pymobiledevice3', ['lockdown', 'info', '--udid', serial, '--json'])
    if (!raw) {
        return null
    }
    try {
        const parsed = JSON.parse(raw)
        return describeInfo({
            name: parsed.DeviceName || serial,
            version: parsed.ProductVersion,
            architecture: parsed.CPUArchitecture,
            productType: parsed.ProductType
        })
    }
    catch (err) {
        return null
    }
}

const readSimulatorInfo = async(serial) => {
    const sim = await findSimulator(serial)
    return sim && {
        name: sim.name,
        os_version: `${sim.platform} ${sim.version}`,
        architecture: 'arm64',
        foldable: sim.foldable,
        // Its type, com.apple.CoreSimulator.SimDeviceType.iPad-Pro-11-inch-M4-8GB, says what it stands for.
        extended: {device: {ProductType: sim.deviceType.split('.').pop() || null}}
    }
}

const resolveIosDeviceInfo = async(options, log) => {
    let deviceInfo = {name: options.serial, os_version: 'iOS 0.0', architecture: 'arm64', extended: {device: {}}}
    let source = 'fallback'

    const simulatorInfo = options.isSimulator ? await readSimulatorInfo(options.serial) : null
    if (simulatorInfo) {
        deviceInfo = simulatorInfo
        source = 'simctl'
        options.foldable = simulatorInfo.foldable
    }
    else if (!options.isSimulator) {
        try {
            deviceInfo = readDevicectlInfo(describeDevice(await details(options.serial, 'details')))
            source = 'devicectl'
        }
        catch {
            // The list works without a connection, and for an Apple TV, which the other two cannot reach.
            const fallback = readIdeviceInfo(options.serial) || readPymobiledeviceInfo(options.serial) ||
                await listDevices()
                    .then(devices => readDevicectlInfo(devices.find(device => device.udid === options.serial)))
                    .catch(() => null)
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

/** The provider passes this on to the farm, to which the worker itself is not connected yet. */
const tellProvider = message => {
    if (process.send && process.connected) {
        process.send(message, () => {})
    }
}

const tellIdentity = ({deviceInfo, deviceName}) => {
    const [platform, version] = deviceInfo.os_version.split(' ')
    // Nothing could be read from a device of version 0.0.
    if (version && version !== '0.0') {
        tellProvider({identity: {
            name: deviceName, platform, version,
            architecture: deviceInfo.architecture,
            type: deviceTypeOf(deviceInfo, deviceName)
        }})
    }
}

const startWdaWorker = async(options) => {
    options.manualWda = true
    const wdaService = createWdaService(options)
    // On a simulator WebDriverAgent listens on this Mac, so it needs ports of its own.
    const ports = options.isSimulator ? [options.wdaPort, options.mjpegPort] : []
    // It answers everyone who can reach the device, so it must not outlive the worker.
    process.once('exit', () => wdaService.cleanup(options.serial))
    wdaService.onTrouble = tellProvider
    try {
        await wdaService.start(options.serial, ...ports)
    }
    catch (/** @type {any} */ err) {
        await wdaService.cleanup(options.serial)
        if (err?.problem) {
            tellProvider({problem: err.problem, text: err.message, retryAfterMs: err.retryAfterMs})
            // A provider that hears of the exit first does not read what was said before.
            await delay(200)
        }
        lifecycle.fatal(err instanceof Error ? err : String(err))
    }
    options.wdaRunnerBundleId = wdaService.runnerBundleId
    options.restartWda = () => wdaService.restart(options.serial, ...ports)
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
            tellIdentity(options)
            if (options.isSimulator) {
                await waitForBoot(options.serial)
                    .catch(error => log.warn('Nothing tells whether the simulator has started: %s', error.message))
            }
            options.tv = isTvOs(options.deviceInfo)
            const manualWda = usesWdaManualControl(options)
            if (options.tv && manualWda) {
                options.screenCaptureMode = 'mjpeg'
            }
            options.nativeDevice = createDevice(options)
            lifecycle.observe(() => options.nativeDevice.close())

            if (manualWda) {
                log.info('Using WDA for manual control of %s', options.deviceInfo.os_version)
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
