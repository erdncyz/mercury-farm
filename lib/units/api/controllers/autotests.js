import * as apiutil from '../../../util/apiutil.js'
import groups from './groups.js'
import dbapi from '../../../db/api.js'
import {runTransaction} from '../../../wire/transmanager.js'
import datautil from '../../../util/datautil.js'
import logger from '../../../util/logger.js'
import * as Sentry from '@sentry/node'
import _ from 'lodash'
import useDevice, {UseDeviceError} from '../helpers/useDevice.js'
import {InstallMessage} from '../../../wire/wire.js'
import BuildModel from '../../../db/models/build/index.js'

const log = logger.createLogger('api:controllers:autotests')

// iOS devices are not guaranteed to carry the `ios` boolean: the live records
// use `platform: 'iOS'/'tvOS'` and `manufacturer: 'Apple'` instead. Mirror the
// detection used by the device-type filter so build snapshots label correctly.
function isIosDevice(device) {
    return device.ios === true ||
        /^(ios|tvos)$/i.test(device.platform || '') ||
        /^apple$/i.test(device.manufacturer || '')
}

// Snapshot the devices of an autotests group into its build record so the
// run history stays intact even after the group itself is deleted.
function syncBuildDevices(buildId) {
    return dbapi.getGroup(buildId)
        .then(function(group) {
            if (!group) {
                // The run is over meanwhile, and its record is complete.
                return
            }
            return dbapi.loadDevicesBySerials(group.devices || []).then(function(devices) {
                return BuildModel.updateBuild(buildId, {
                    devices: (devices || []).map(function(device) {
                        return {
                            serial: device.serial,
                            model: device.model || null,
                            marketName: device.marketName || null,
                            version: device.version || null,
                            manufacturer: device.manufacturer || null,
                            ios: isIosDevice(device)
                        }
                    })
                })
            })
        })
        .catch(function(err) {
            log.error('Failed to sync build devices: %s', err?.message || err)
        })
}

// Reserve specific devices: reuse the filtered capture path with a
// serial $in condition so the free/ready/bookable checks and locking
// still apply, and needAmount guarantees all requested serials are taken.
function serialsToBody(serialList, needAmount) {
    return {
        amount: serialList.length,
        needAmount: needAmount === undefined ? true : needAmount,
        isInternal: true,
        filters: {serial: {$in: serialList}}
    }
}

// Mercury has no Appium connection to an LG TV or a Roku. A run gets one only by asking for its
// type or serial, so adding such a TV to the farm changes nothing for the runs that name no type.
const WITHOUT_APPIUM = ['webOS', 'Roku']

function amountToBody({amount, need_amount: needAmount, type, abi, model, version, sdk}) {
    return {
        amount,
        needAmount,
        isInternal: true,
        filters: {abi, model, version, sdk, ...type ? {type} : {platform: {$nin: WITHOUT_APPIUM}}}
    }
}

function parseSerials(serials) {
    return _.uniq(_.compact((serials || '').split(',').map(serial => serial.trim())))
}

// How many devices a run may have.
const mostDevices = ({privilege}) => privilege === apiutil.USER ? 2 : Infinity

function captureDevices(req, res) {
    const amount = req.query.amount
    const needAmount = req.query.need_amount
    const runId = req.query.run // instead of group name
    const project = (req.query.project || '').toString().trim().slice(0, 120) || null
    const serialList = parseSerials(req.query.serials)
    const email = req.user.email
    const privilege = req.user.privilege
    const username = req.user.name
    const runUrl = req.query.runUrl
    const timeout = Number(req.query.timeout) * 1000 // because Date use milliseconds
    const now = Date.now()
    const start = new Date(now)
    const stop = new Date(now + timeout)
    const dates = apiutil.computeGroupDates({start: start, stop: stop}, apiutil.ONCE, 0)
    const state = apiutil.READY
    if (!serialList.length && !amount) {
        apiutil.respond(res, 400, 'Bad Request (amount or serials is required)')
        return
    }
    const requestedDevices = serialList.length || Number(amount)
    if (requestedDevices > mostDevices(req.user)) {
        apiutil.respond(res, 400, 'Non admins cant use more than 2 devices')
        return
    }
    log.info('Creating group for autotests with params')
    log.info('Devices amount - %s', amount)
    log.info('Need amount - %s', needAmount)
    log.info('Serials - %s', serialList.join(',') || '-')
    log.info('Run Id - %s', runId)
    log.info('Timeout - %s', timeout)
    return groups.createGroupFunc(res, apiutil.ONCE, email, 0, runId, username, privilege, false, dates, start, stop, 0, state, runUrl)
        .then(function(group) {
            if (typeof group !== 'boolean' && group) {
                const deviceReq = { // fucking hell
                    params: {
                        id: group.id
                    },
                    query: {},
                    body: serialList.length ? serialsToBody(serialList, needAmount) : amountToBody(req.query),
                    user: req.user,
                }
                const build = {
                    id: group.id,
                    name: runId,
                    project: project,
                    runUrl: runUrl || null,
                    owner: {
                        email: email,
                        name: username
                    },
                    state: 'running',
                    started: start,
                    plannedStop: stop,
                    releasedAt: null,
                    testResult: null,
                    scenarios: [],
                    devices: []
                }
                return dbapi.addAdminsToGroup(group.id)
                    .then(() => groups.addGroupDevices(deviceReq, res))
                    .then(function(allocatedGroup) {
                        if (!allocatedGroup) {
                            return null
                        }
                        return BuildModel.createBuild(build)
                            .then(() => syncBuildDevices(group.id))
                            .then(() => allocatedGroup)
                    })
            }
            else if (!res.headersSent) {
                apiutil.respond(res, 403, 'Forbidden (groups number quota is reached, autotests)')
            }
        })
        .catch(function(err) {
            apiutil.internalError(res, 'Failed to create group', err)
        })
}

async function addDevices(req, res) {
    const serialList = parseSerials(req.query.serials)
    if (!serialList.length && !req.query.amount) {
        apiutil.respond(res, 400, 'Bad Request (amount or serials is required)')
        return
    }

    const id = req.params.id
    const body = serialList.length ? serialsToBody(serialList, req.query.need_amount) : amountToBody(req.query)
    const group = await groups.addGroupDevices({
        params: {id},
        query: {},
        body: {...body, most: mostDevices(req.user)},
        user: req.user
    }, res)
    if (group) {
        await syncBuildDevices(id)
    }
    return group
}

function freeDevices(req, res) {
    const groupId = req.query.group
    // Optional test outcome reported by the client on release; shown as a
    // PASSED/FAILED badge on the Builds page. Left unset when not reported.
    const testResult = ['passed', 'failed'].includes(req.query.result) ? req.query.result : null
    const request = {
        body: {
            ids: groupId
        },
        user: req.user,
        query: {
            redirected: true
        },
        options: req.options,
        automation: true,
        onGroupDeleted: async function(group) {
            const patch = {
                state: 'finished',
                releasedAt: new Date()
            }
            if (testResult) {
                patch.testResult = testResult
            }
            if (group.devices?.length) {
                const devices = await dbapi.loadDevicesBySerials(group.devices)
                patch.devices = (devices || []).map(function(device) {
                    return {
                        serial: device.serial,
                        model: device.model || null,
                        marketName: device.marketName || null,
                        version: device.version || null,
                        manufacturer: device.manufacturer || null,
                        ios: isIosDevice(device)
                    }
                })
            }
            return BuildModel.updateBuild(group.id, patch)
        }
    }
    return groups.deleteGroups(request, res)
}

// An upload is known by its "apk" address, where the page also finds the app's manifest. A device reads the file itself.
const UPLOADED_APP = /^\/s\/(?:apk|blob)(\/.+)$/

/**
 * Where a device downloads an app from. An upload to this Mercury becomes a path: the device knows its own way to
 * the storage, and the name the caller uses ("localhost", for one) can mean something else on the device's machine.
 *
 * @param {string} address
 * @param {(string | undefined)[]} ownHosts
 * @returns {string | null} nothing when this is no web address
 */
export function appAddress(address, ownHosts) {
    const url = URL.parse(address, `http://${ownHosts[0]}`)
    if (!url || !/^https?:$/.test(url.protocol)) {
        return null
    }
    const upload = ownHosts.includes(url.hostname) && UPLOADED_APP.exec(url.pathname)
    return upload ? `/s/blob${upload[1]}` : address
}

// The caller uses the device, or reserved it and has not opened it yet.
function isForUser(device, user) {
    return device.owner ? device.using : device.group?.owner?.email === user.email
}

async function installOnDevice(req, res) {
    const serial = req.params.serial
    const {authUrl, channelRouter, push, sub} = req.options
    const href = appAddress(req.body.url, [req.hostname, URL.parse(authUrl || '')?.hostname])
    if (!href) {
        apiutil.respond(res, 400, 'Bad Request (url is not a web address)')
        return
    }
    const installFlags = _.without(`${apiutil.getBodyParameter(req.body, 'installFlags') || ''}`.split(','), '')
    log.info('Installing an app from "%s" on "%s" with the flags "%s"', href, serial, installFlags)
    try {
        const device = await dbapi.loadDevice(req.user.groups.subscribed, serial)
        if (!device) {
            apiutil.respond(res, 404, 'Device not found')
            return
        }
        datautil.normalize(device, req.user)
        if (!device.present || !device.ready || !isForUser(device, req.user)) {
            apiutil.respond(res, 403, 'Device is not owned by you or is not available')
            return
        }
        await runTransaction(device.channel, InstallMessage, {
            href,
            launch: false,
            isApi: true,
            manifest: JSON.stringify({package: 'app_from_api', application: {launcherActivities: []}}),
            installFlags,
            jwt: req.internalJwt
        }, {sub, push, channelRouter, timeout: apiutil.INSTALL_APK_WAIT})
        apiutil.respond(res, 200, 'Installed successfully')
    }
    catch (/** @type {any} */ err) {
        if (err?.source === serial) {
            apiutil.respond(res, 400, err.data)
        }
        else if (/^Timeout/.test(err?.message)) {
            apiutil.respond(res, 504, 'Device is not responding')
        }
        else {
            apiutil.internalError(res, 'Failed to install the app', err)
        }
    }
}

async function useAndConnectDevice(req, res) {
    const serial = req.hasOwnProperty('body') ? req.body.serial : req.query.serial
    try {
        const device = await dbapi.loadDevice(req.user.groups.subscribed, serial)
        if (WITHOUT_APPIUM.includes(device?.platform)) {
            return apiutil.respond(res, 400, `Bad Request (Mercury has no Appium connection to a ${device.platform} device)`)
        }
        const remoteConnectUrl = await useDevice({
            user: req.user,
            device,
            channelRouter: req.options.channelRouter,
            push: req.options.push,
            sub: req.options.sub,
            usage: 'automation',
            groupId: device?.group?.id,
            log
        })

        return res.json({
            success: true,
            description: 'Device is in use and remote connection is enabled',
            platform: device.platform,
            remoteConnectUrl
        })
    }
    catch (/** @type {any} */err) {
        switch (err) {
        case UseDeviceError.NOT_FOUND:
            return res.status(404).json({
                success: false,
                description: 'Device not found'
            })

        case UseDeviceError.ALREADY_IN_USE:
            return res.status(403).json({
                success: false,
                description: 'Device is currently in use or not available'
            })

        case UseDeviceError.FAILED_JOIN:
            Sentry.captureMessage('504: Device is not responding (failed to join group)')
            return apiutil.respond(res, 504, 'Device is not responding (failed to join group)')

        case UseDeviceError.FAILED_CONNECT:
            Sentry.captureMessage('504: Device is not responding (failed to connect to device)')
            return apiutil.respond(res, 504, 'Device is not responding (failed to connect to device)')

        default:
            log.error('Failed to load device "%s": %s', req.params.serial, err)
            apiutil.respond(res, 500, 'Failed to load device', {deviceSerial: req.params.serial})
        }
    }
}
export {captureDevices}
export {freeDevices}
export {installOnDevice}
export {useAndConnectDevice}
export {addDevices}
export default {
    captureDevices: captureDevices,
    freeDevices: freeDevices,
    installOnDevice: installOnDevice,
    useAndConnectDevice: useAndConnectDevice,
    addDevices: addDevices
}
