/* *
 * Copyright 2025 contains code contributed by V Kontakte LLC - Licensed under the Apache license 2.0
 * */
import {MongoServerError} from 'mongodb'
import _ from 'lodash'
import db from '../../index.js'
import * as apiutil from '../../../util/apiutil.js'
import {readAdbKey} from '../../../util/adb-key.js'
import logger from '../../../util/logger.js'

import AllModel from '../all/index.js'
import GroupModel from '../group/index.js'
import wireutil from '../../../wire/util.js'
import UserChangeHandler from '../../handlers/user/index.js'

const log = logger.createLogger('dbapi:user')

/*
===========================================================
==================== without change DB ====================
===========================================================
*/

// dbapi.getUsers = function() {
export const getUsers = function() {
    return db.users.find().toArray()
}

// dbapi.loadUser = function(email) {
export const loadUser = function(email) {
    return db.users.findOne({email: email})
}

export const GLOBAL_RUNTIME_SETTINGS_KEYS = ['androidRuntimeSettings', 'iosRuntimeSettings']

// Device runtime settings are chosen by admins and shared by every user, so they
// live on the MERCURY_ADMIN_EMAIL user next to the global alert message.
export const loadGlobalRuntimeSettings = async function() {
    const adminUser = await loadUser(apiutil.MERCURY_ADMIN_EMAIL)
    const settings = adminUser?.settings || {}
    return Object.fromEntries(GLOBAL_RUNTIME_SETTINGS_KEYS
        .filter((key) => settings[key] && typeof settings[key] === 'object')
        .map((key) => [key, settings[key]]))
}

// dbapi.lookupUsersByAdbKey = function(fingerprint) {
export const lookupUsersByAdbKey = function(fingerprint) {
    return db.users.find({
        'adbKeys.fingerprint': fingerprint
    }).toArray()
}

// dbapi.lookupUserByAdbFingerprint = function(fingerprint) {
export const lookupUserByAdbFingerprint = function(fingerprint) {
    return db.users.find(
        {adbKeys: {$elemMatch: {fingerprint: fingerprint}}}
        // @ts-ignore
        , {email: 1, name: 1, group: 1, _id: 0}
    ).toArray()
        .then(function(users) {
            switch (users.length) {
            case 1:
                return users[0]
            case 0:
                return null
            default:
                throw new Error('Found multiple users for same ADB fingerprint')
            }
        })
}

// dbapi.getEmails = function() {
export const getEmails = function() {
    return db.users
        .find({
            privilege: {
                $ne: apiutil.ADMIN
            }
        })
        .project({email: 1, _id: 0})
        .toArray()
}

// dbapi.getAdmins = function() {
export const getAdmins = function() {
    return db.users
        .find({
            privilege: apiutil.ADMIN
        })
        .project({email: 1, _id: 0})
        .toArray()
}

/*
====================================================================
==================== changing DB - use handlers ====================
====================================================================
*/

// dbapi.createUser = function(email, name, ip) {
export const createUser = async(email, name, ip, privilege) => {
    const rootGroup = await GroupModel.getRootGroup()
    const adminUser = await loadUser(rootGroup?.owner.email)
    let userObj = {
        email: email,
        name: name,
        ip: ip,
        group: wireutil.makePrivateChannel(),
        lastLoggedInAt: AllModel.getNow(),
        createdAt: AllModel.getNow(),
        forwards: [],
        settings: {},
        acceptedPolicy: false,
        privilege: privilege || (adminUser ? apiutil.USER : apiutil.ADMIN),
        groups: {
            subscribed: [],
            lock: false,
            quotas: {
                allocated: {
                    number: adminUser ? adminUser.groups.quotas.defaultGroupsNumber : rootGroup?.envUserGroupsNumber,
                    duration: adminUser ? adminUser.groups.quotas.defaultGroupsDuration : rootGroup?.envUserGroupsDuration
                },
                consumed: {
                    number: 0,
                    duration: 0
                },
                defaultGroupsNumber: adminUser ? 0 : rootGroup?.envUserGroupsNumber,
                defaultGroupsDuration: adminUser ? 0 : rootGroup?.envUserGroupsDuration,
                defaultGroupsRepetitions: adminUser ? 0 : rootGroup?.envUserGroupsRepetitions,
                repetitions: adminUser ? adminUser.groups.quotas.defaultGroupsRepetitions : rootGroup?.envUserGroupsRepetitions
            }
        }
    }
    const stats = await db.users.insertOne(userObj)
    if (stats.insertedId) {
        UserChangeHandler.sendUserChange(userObj, false, [], 'created', ['settings'])

        await GroupModel.addGroupUser(rootGroup?.id, email)
        const newUser = await loadUser(email)

        // @ts-ignore
        stats.changes = [
            {new_val: {...newUser}}
        ]
    }
    return stats
}


// dbapi.saveUserAfterLogin = function(user) {
export const saveUserAfterLogin = function(user) {
    const updateData = {
        name: user?.name,
        ip: user?.ip,
        lastLoggedInAt: AllModel.getNow()
    }

    if (user?.privilege) {
        updateData.privilege = user?.privilege
    }

    return db.users.updateOne({email: user?.email}, {$set: updateData})
        // @ts-ignore
        .then(stats => {
            if (stats.modifiedCount === 0) {
                return createUser(user?.email, user?.name, user?.ip, user?.privilege)
            }
            return stats
        })
}

// dbapi.updateUsersAlertMessage = function(alertMessage) {
export const updateUsersAlertMessage = async function(alertMessage) {
    const oldUser = await db.users.findOne({email: apiutil.MERCURY_ADMIN_EMAIL})
    const newUser = await db.users.findOneAndUpdate(
        {
            email: apiutil.MERCURY_ADMIN_EMAIL
        }
        , {
            $set: Object.fromEntries(Object.entries(alertMessage).map(([key, value]) =>
                ['settings.alertMessage.' + key, value]
            )),
        },
        {returnDocument: 'after'}
    )

    var userModifided = false
    const userMatching = oldUser !== null
    if (newUser) {
        userModifided = UserChangeHandler.updateUserHandler(oldUser, newUser)
    }
    return {modifiedCount: userModifided ? 1 : 0, matchedCount: userMatching ? 1 : 0, newUser: newUser}
}


// dbapi.updateUserSettings = function(email, changes) {
export const updateUserSettings = async function(email, changes) {
    const oldUser = await loadUser(email)
    // In one step: another setting may be saved at the same moment.
    const newUser = await db.users.findOneAndUpdate(
        {email},
        [{$set: {settings: {$mergeObjects: ['$settings', {$literal: changes}]}}}],
        {returnDocument: 'after'}
    )
    UserChangeHandler.updateUserHandler(oldUser, newUser)
}

/** @returns {import('mongodb').Collection<{email: string, adbKeys?: {title: string, fingerprint: string, publicKey?: string}[]}>} */
function adbKeyOwners() {
    return db.connection.collection('users')
}

/**
 * @param {string} email
 * @param {{title: string, fingerprint: string, publicKey?: string}} key without publicKey when only its fingerprint is known
 */
export const insertUserAdbKey = async function(email, {title, fingerprint, publicKey}) {
    if (typeof fingerprint !== 'string' || !fingerprint.trim()) {
        throw new Error('Invalid ADB fingerprint')
    }

    // Also check ownership on installations awaiting the unique index.
    if (await db.users.findOne({'adbKeys.fingerprint': fingerprint}, {projection: {_id: 1}})) {
        return false
    }
    try {
        const result = await adbKeyOwners().updateOne(
            {email, 'adbKeys.fingerprint': {$ne: fingerprint}},
            {$push: {adbKeys: {title, fingerprint, ...publicKey && {publicKey}}}}
        )
        if (result.modifiedCount) {
            return true
        }
        if (await db.users.findOne({email, 'adbKeys.fingerprint': fingerprint})) {
            return false
        }
        throw new Error('ADB key owner not found')
    }
    catch (err) {
        if (err instanceof MongoServerError && err.code === 11000 && err.keyPattern?.['adbKeys.fingerprint']) {
            return false
        }
        throw err
    }
}

/**
 * Adds the key itself to one that was registered by its fingerprint, once a device has seen it.
 *
 * @param {string} fingerprint
 * @param {string} publicKey
 */
export const completeUserAdbKey = async function(fingerprint, publicKey) {
    const key = await readAdbKey(publicKey)
    if (key.fingerprint !== fingerprint) {
        throw new Error('The key does not match its fingerprint')
    }
    return adbKeyOwners().updateOne(
        {adbKeys: {$elemMatch: {fingerprint, publicKey: {$exists: false}}}},
        {$set: {'adbKeys.$.publicKey': key.publicKey}}
    )
}

// The pages that this user has open go by what the user may do, too.
const setPrivilege = async(email, privilege) => {
    const user = await db.users.findOneAndUpdate({email}, {$set: {privilege}}, {returnDocument: 'after'})
    if (user) {
        UserChangeHandler.sendUserChange(user, false, [], 'updated', ['settings'])
    }
    return user
}

/** @param {string} email */
export const grantAdmin = email => setPrivilege(email, apiutil.ADMIN)

/** @param {string} email */
export const revokeAdmin = email => setPrivilege(email, apiutil.USER)

// dbapi.acceptPolicy = function(email) {
export const acceptPolicy = function(email) {
    return db.users.updateOne({email: email}, {
        $set: {
            acceptedPolicy: true
        }
    })
}

// Pages show how much of their quota the users have taken.
const updateConsumedQuota = async(filter, change) => {
    const user = await db.users.findOneAndUpdate(filter, change, {returnDocument: 'after'})
    if (user) {
        UserChangeHandler.sendUserChange(user, false, [], 'updated', ['view'])
    }
    return !!user
}

/**
 * Counts one more group of this user. The check and the change are one step, because another group may begin
 * or end at the same moment.
 *
 * @param {string} email
 * @returns {Promise<boolean>} false if the user has as many groups as allowed
 */
export const reserveUserGroupInstance = email => updateConsumedQuota(
    {email, $expr: {$lt: ['$groups.quotas.consumed.number', '$groups.quotas.allocated.number']}},
    {$inc: {'groups.quotas.consumed.number': 1}}
)

/** @param {string} email */
export const releaseUserGroupInstance = email => updateConsumedQuota(
    {email, 'groups.quotas.consumed.number': {$gt: 0}},
    {$inc: {'groups.quotas.consumed.number': -1}}
)

/**
 * Counts how long the devices of a group are booked for, or no longer are, towards what its owner may book.
 *
 * @returns {Promise<boolean>} false if that would be more than the owner may
 */
export const updateUserGroupDuration = async(email, oldDuration, newDuration) => {
    const more = newDuration - oldDuration
    if (!more) {
        return true
    }

    const duration = {$add: ['$groups.quotas.consumed.duration', more]}
    const isCounted = await updateConsumedQuota(
        {email, ...more > 0 && {$expr: {$lte: [duration, '$groups.quotas.allocated.duration']}}},
        [{$set: {'groups.quotas.consumed.duration': {$max: [0, duration]}}}]
    )
    return more < 0 || isCounted
}

/**
 * Counts the groups of every user again. Earlier versions counted wrongly when one began while another ended,
 * and at some point refused new ones.
 */
export const settleQuotas = async() => {
    const users = await db.users.find({'groups.quotas.consumed': {$ne: null}}).toArray()
    const groups = _.groupBy(await db.groups.find().toArray(), 'owner.email')

    await Promise.all(users.map(async({email, groups: {quotas: {consumed}}}) => {
        const own = groups[email] || []
        const counted = {number: own.length, duration: _.sumBy(own, 'duration')}
        if (!_.isEqual(consumed, counted)) {
            await db.users.updateOne({email, 'groups.quotas.consumed': consumed}, {$set: {'groups.quotas.consumed': counted}})
            log.info('User "%s" has %s group(s), not %s', email, counted.number, consumed.number)
        }
    }))
}

export const updateUserGroupsQuotas = async(email, duration, number, repetitions) => {
    const oldUser = await db.users.findOne({email: email})

    const consumed = oldUser?.groups.quotas.consumed.duration
    const allocated = oldUser?.groups.quotas.allocated.duration
    const consumedNumber = oldUser?.groups.quotas.consumed.number
    const allocatedNumber = oldUser?.groups.quotas.allocated.number

    const newUser = await db.users.findOneAndUpdate(
        {email: email}
        , {
            $set: {
                'groups.quotas.allocated.duration': duration && consumed <= duration &&
                (!number || consumedNumber <= number) ? duration : allocated,
                'groups.quotas.allocated.number': number && consumedNumber <= number &&
                (!duration || consumed <= duration) ? number : allocatedNumber,
                'groups.quotas.repetitions': repetitions || oldUser?.groups.quotas.repetitions
            }
        },
        {returnDocument: 'after'}
    )

    var userModifided = false
    if (newUser) {
        userModifided = UserChangeHandler.updateUserHandler(oldUser, newUser)
    }

    return {modifiedCount: userModifided ? 1 : 0, newUser: newUser}
}

export const updateDefaultUserGroupsQuotas = async(email, duration, number, repetitions) => {
    const oldUser = await db.users.findOne({email: email})
    const newUser = await db.users.findOneAndUpdate(
        {email: email}
        , [{
            $set: {
                'groups.quotas.defaultGroupsDuration': {
                    $cond: [
                        {
                            $ne: [duration, null]
                        },
                        duration,
                        '$groups.quotas.defaultGroupsDuration'
                    ]
                },
                'groups.quotas.defaultGroupsNumber': {
                    $cond: [
                        {
                            $ne: [number, null]
                        },
                        number,
                        '$groups.quotas.defaultGroupsNumber'
                    ]
                },
                'groups.quotas.defaultGroupsRepetitions': {
                    $cond: [
                        {
                            $ne: [repetitions, null]
                        },
                        repetitions,
                        '$groups.quotas.defaultGroupsRepetitions'
                    ]
                }
            }
        }],
        {returnDocument: 'after'}
    )
    var userModifided = false
    if (newUser) {
        userModifided = UserChangeHandler.updateUserHandler(oldUser, newUser)
    }
    return {modifiedCount: userModifided ? 1 : 0, newUser: newUser}
}

// dbapi.deleteUserAdbKey = function(email, fingerprint) {
export const deleteUserAdbKey = function(email, fingerprint) {
    if (typeof fingerprint !== 'string' || !fingerprint) {
        throw new Error('Invalid ADB fingerprint')
    }
    return adbKeyOwners().updateOne({email}, {$pull: {adbKeys: {fingerprint}}})
}

// dbapi.resetUserSettings = function(email) {
export const resetUserSettings = async function(email) {
    let settings = {}
    if (email === apiutil.MERCURY_ADMIN_EMAIL) {
        // Keep the shared device runtime settings; they are not personal preferences.
        settings = await loadGlobalRuntimeSettings()
    }
    return db.users.updateOne({email: email},
        {
            $set: {
                settings
            }
        })
}

export const deleteUser = async function(email) {
    const deletedUser = await db.users.findOneAndDelete({email: email})
    await db.teams.updateMany({users: email}, {$pull: {users: email}})
    UserChangeHandler.sendUserChange(deletedUser, false, [], 'deleted', ['settings'])
    return {deletedCount: deletedUser !== null ? 1 : 0}
}


/*
====================================================
==================== deprecated ====================
====================================================
*/

/**
 * @deprecated Do not use locks in database.
 */
export const setLockOnUser = function(email, state) {
    return db.users.findOne({email: email}).then(oldDoc => {
        if (!oldDoc || !oldDoc.groups) {
            throw new Error(`User with email ${email} not found or groups field is missing.`)
        }
        return db.users.updateOne(
            {email: email},
            {
                $set: {
                    'groups.lock': oldDoc.groups.lock !== state ? state : oldDoc.groups.lock
                }
            }
        )
            .then(updateStats => {
                return db.users.findOne({email: email}).then(newDoc => {
                    // @ts-ignore
                    updateStats.changes = [
                        {new_val: {...newDoc}, old_val: {...oldDoc}}
                    ]
                    return updateStats
                })
            })
    })
}

export const getUserAdbKeys = function(email) {
    return db.users.findOne({email: email})
        .then(user => user?.adbKeys || [])
}
