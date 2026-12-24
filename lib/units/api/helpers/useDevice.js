import {EventEmitter} from 'events'
import {SocketWrapper} from '../../../util/zmqutil.js'
import datautil from '../../../util/datautil.js'
import deviceutil from '../../../util/deviceutil.js'
import wireutil from '../../../wire/util.js'
import * as apiutil from '../../../util/apiutil.js'
import {describeAdbKeys} from '../../../util/adb-key.js'
import {WireRouter} from '../../../wire/router.js'
import wire from '../../../wire/index.js'
import {v4 as uuidv4} from 'uuid'
import {Log} from '../../../util/logger.js'
import {runTransaction} from '../../../wire/transmanager.js'
import {ConnectStartedMessage, GroupMessage, JoinGroupMessage, OwnerMessage, TransactionDoneMessage, UngroupMessage} from '../../../wire/wire.js'

export const UseDeviceError = Object.freeze({
    NOT_FOUND: 0,
    ALREADY_IN_USE: 1,
    FAILED_JOIN: 2,
    FAILED_CONNECT: 3
})

/**
 * @param {Object} params
 * @param {any} params.user
 * @param {any} params.device
 * @param {EventEmitter} params.channelRouter
 * @param {SocketWrapper} params.push
 * @param {SocketWrapper} params.sub
 * @param {string|null=} params.usage
 * @param {string|null=} params.groupId
 * @param {Log=} params.log
 * @returns {Promise<string>}
 */
const useDevice = ({user, device, channelRouter, push, sub, usage = null, groupId = null, log}) => new Promise(async(resolve, reject) => {
    if (!device) {
        return reject(UseDeviceError.NOT_FOUND)
    }

    const rentTime = (new Date(device.group.lifeTime.stop)).getTime() - Date.now()
    // GroupMessage.timeout is an uint32, so only pass a sane positive value.
    // Anything else lets the device fall back to its own --group-timeout.
    const timeout = Number.isFinite(rentTime) && rentTime > 0 ? Math.floor(rentTime) : 0
    log?.info('Using device "%s" in group "%s" with a timeout of %s ms', device.serial, device.group.name, timeout)

    datautil.normalize(device, user)
    if (!deviceutil.isAddable(device)) {
        return reject(UseDeviceError.ALREADY_IN_USE)
    }

    const deviceRequirements = wireutil.toDeviceRequirements({
        serial: {
            value: device.serial,
            match: 'exact'
        }
    })

    try {
        await runTransaction(device.channel, UngroupMessage, {
            requirements: deviceRequirements
        }, {sub, push, channelRouter})
    }
    catch (/** @type {any} */e) {
        log?.info('Transaction failed: %s', e?.message)
    }

    const responseTimeout = setTimeout(function() {
        channelRouter.removeListener(wireutil.global, useDeviceMessageListener)
        return reject(UseDeviceError.FAILED_JOIN)
    }, apiutil.GRPC_WAIT_TIMEOUT)

    const useDeviceMessageListener = new WireRouter()
        .on(JoinGroupMessage, function(channel, message) {
            log?.info('Device "%s" was joined by "%s"', message.serial, message.owner?.email)

            if (message.serial === device.serial && message.owner?.email === user.email) {
                clearTimeout(responseTimeout)
                channelRouter.removeListener(wireutil.global, useDeviceMessageListener)

                const responseChannel = 'txn_' + uuidv4()
                sub.subscribe(responseChannel)

                const cleanup = () => {
                    clearTimeout(connectTimeout)
                    channelRouter.removeListener(responseChannel, messageListener)
                    sub.unsubscribe(responseChannel)
                }
                const failConnect = () => {
                    cleanup()
                    reject(UseDeviceError.FAILED_CONNECT)
                }
                const connectTimeout = setTimeout(failConnect, (/^(ios|tvos)$/i.test(device.platform) || device.manufacturer === 'Apple') ? 120000 : apiutil.GRPC_WAIT_TIMEOUT)
                const messageListener = new WireRouter()
                    .on(TransactionDoneMessage, (_, reply) => {
                        if (reply.source === device.serial && !reply.success) {
                            failConnect()
                        }
                    })
                    .on(ConnectStartedMessage, (_, reply) => {
                        if (reply.serial === device.serial) {
                            cleanup()
                            resolve(reply.url)
                        }
                    })
                    .handler()

                channelRouter.on(responseChannel, messageListener)
                push.send([
                    device.channel,
                    wireutil.transaction(responseChannel, new wire.ConnectStartMessage('automation'))
                ])
            }
        })
        .handler()

    channelRouter.on(wireutil.global, useDeviceMessageListener)

    try {
        await runTransaction(device.channel, GroupMessage, {
            owner: OwnerMessage.create({
                email: user.email,
                name: user.name,
                group: groupId || user.group
            }),
            requirements: deviceRequirements,
            timeout: timeout || undefined,
            usage: usage || undefined,
            ...describeAdbKeys(user.adbKeys)
        }, {sub, push, channelRouter})
    }
    catch (/** @type {any} */e) {
        log?.info('Transaction failed: %s', e?.message)
        clearTimeout(responseTimeout)
        channelRouter.removeListener(wireutil.global, useDeviceMessageListener)
        return reject(UseDeviceError.FAILED_JOIN)
    }
})

export default useDevice
