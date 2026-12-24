/**
 * Copyright 2019 contains code contributed by Orange SA, authors: Denis Barbaron - Licensed under the Apache license 2.0
 **/

export default {
    users: {
        primaryKey: 'email',
    },
    accessTokens: {
        primaryKey: 'id',
    },
    vncauth: {
        primaryKey: 'password',
    },
    devices: {
        primaryKey: 'serial',
    },
    logs: {
        primaryKey: 'id',
    },
    groups: {
        primaryKey: 'id',
    },
    stats: {
        primaryKey: 'id',
    },
    builds: {
        primaryKey: 'id',
    },
    deviceUsage: {
        primaryKey: 'id',
    },
} as const
