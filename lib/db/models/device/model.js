/* *
 * Copyright 2025 contains code contributed by V Kontakte LLC - Licensed under the Apache license 2.0
 * */
// @ts-nocheck
import logger from '../../../util/logger.js'
import db from '../../index.js'
import GroupModel from '../group/index.js'

const log = logger.createLogger('dbapi:device')

/*
===========================================================
==================== without change DB ====================
===========================================================
*/

// dbapi.loadUserDevices = function(email) {
export const loadUserDevices = function(email) {
    return db.users.findOne({email: email}).then(user => {
        let userGroups = user?.groups.subscribed
        return db.devices.find(
            {
                'owner.email': email,
                present: true,
                'group.id': {$in: userGroups}
            }
        ).toArray()
    })
}

// dbapi.loadPresentDevices = function() {
export const loadPresentDevices = function() {
    return db.devices.find({present: true}).toArray()
}

export const loadDeviceBySerial = function(serial) {
    return db.devices.findOne({serial})
}

// dbapi.loadDevicesBySerials = function(serials) {
export const loadDevicesBySerials = function(serials) {
    return db.devices.find({serial: {$in: serials}}).toArray()
}

// dbapi.getDevicesCount = function() {
export const getDevicesCount = function() {
    return db.devices.countDocuments()
}

// dbapi.getOfflineDevicesCount = function() {
export const getOfflineDevicesCount = function() {
    return db.devices.countDocuments(
        {
            present: false
        }
    )
}

// dbapi.getOfflineDevices = function() {
export const getOfflineDevices = function() {
    return db.devices.find(
        {present: false},
        // @ts-ignore
        {_id: 0, 'provider.name': 1}
    ).toArray()
}

// dbapi.getAllocatedAdbPorts = function() {
export const getAllocatedAdbPorts = function() {
    // @ts-ignore
    return db.devices.find({}, {adbPort: 1, _id: 0}).toArray().then(ports => {
        let result = []
        ports.forEach((port) => {
            if (port.adbPort) {
                let portNum
                if (typeof port.adbPort === 'string') {
                    portNum = parseInt(port.adbPort.replace(/["']/g, ''), 10)
                }
                else {
                    portNum = port.adbPort
                }
                result.push(portNum)
            }
        })
        return result.sort((a, b) => a - b)
    })
}

// dbapi.getDeviceDisplaySize = function(serial) {
export const getDeviceDisplaySize = function(serial) {
    return db.devices.findOne({serial: serial})
        .then(result => {
            return result?.display
        })
}

// dbapi.getDeviceType = function(serial) {
export const getDeviceType = function(serial) {
    return db.devices.findOne({serial: serial})
        .then(result => {
            return result?.deviceType
        })
}

/** What people enter for a device in the settings and on its page. */
const ENTERED = ['displayName', 'place', 'storageId', 'adbPort', 'notes']

// The devices to forget. One that has a name, a note or a group of its own stays: with its record all of
// that would be gone, and a TV that is off overnight would come back in the morning as a new one.
export const getDeadDevice = async(time = 60_000) => {
    const {id} = await GroupModel.getRootGroup()
    const grouped = await db.groups.distinct('devices', {id: {$ne: id}})
    return db.devices.find(
        {
            ...Object.fromEntries(ENTERED.map(field => [field, {$in: [null, '']}])),
            serial: {$nin: grouped},
            present: false,
            presenceChangedAt: {$lt: new Date(Date.now() - time)}
        }
    ).project({serial: 1, present: 1, presenceChangedAt: 1}).toArray()
}

// dbapi.generateIndexes = function() {
export const generateIndexes = function() {
    db.devices.createIndex({serial: -1}).then((result) => {
        log.info('Created indexes with result - ' + result)
    })
}

/*
====================================================================
==================== changing DB - use handlers ====================
====================================================================
*/


// dbapi.deleteDevice = function(serial) {
export const deleteDevice = function(serial) {
    return db.devices.deleteOne({serial: serial})
}

/*
====================================================
==================== deprecated ====================
====================================================
*/


