import assert from 'node:assert/strict'
import test from 'node:test'
import DbClient from '../lib/db/index.js'
import {finishUsageSession, getUsageSessions, startUsageSession} from '../lib/db/models/usage/model.js'

const matches = (doc, query) => Object.entries(query).every(([key, value]) => doc[key] === value)

function useFakeDb(devices = []) {
    const sessions = []
    DbClient.connection = {
        collection: (name) => {
            if (name === 'devices') {
                return {findOne: async(query) => devices.find(device => matches(device, query)) || null}
            }
            return {
                createIndex: async() => null,
                findOne: async(query) => sessions.find(session => matches(session, query)) || null,
                insertOne: async(doc) => {
                    sessions.push({...doc})
                },
                updateOne: async(query, update) => {
                    const session = sessions.find(item => matches(item, query))
                    if (session) {
                        Object.assign(session, update.$set)
                    }
                },
                find: () => ({
                    sort: () => ({limit: () => ({toArray: async() => sessions.map(session => ({...session}))})})
                })
            }
        }
    }
    return sessions
}

const owner = (email, group = 'group-1') => ({email, name: email.split('@')[0], group})
const at = (seconds) => new Date(Date.UTC(2026, 11, 8, 9, 0, seconds))

test('join then leave records one completed session with its duration', async() => {
    const sessions = useFakeDb([{serial: 'UDID-1', marketName: 'iPhone 15', provider: {name: 'farm-a'}, display: {url: 'wss://192.168.1.20:443/d/ios/12010/'}}])

    await startUsageSession('UDID-1', owner('meryem@example.com'), 'use', at(0))
    await finishUsageSession('UDID-1', 'leave', at(90))

    assert.equal(sessions.length, 1)
    assert.equal(sessions[0].status, 'completed')
    assert.equal(sessions[0].durationSeconds, 90)
    assert.equal(sessions[0].deviceName, 'iPhone 15')
    assert.equal(sessions[0].provider, 'farm-a')
    assert.equal(sessions[0].host, '192.168.1.20')
})

test('repeated join by the same owner keeps a single running session', async() => {
    const sessions = useFakeDb()

    await startUsageSession('UDID-1', owner('a@example.com'), 'use', at(0))
    await startUsageSession('UDID-1', owner('a@example.com'), 'use', at(30))

    assert.equal(sessions.length, 1)
    assert.equal(sessions[0].status, 'active')
})

test('a new owner closes the previous session before opening its own', async() => {
    const sessions = useFakeDb()

    await startUsageSession('UDID-1', owner('a@example.com'), 'use', at(0))
    await startUsageSession('UDID-1', owner('b@example.com', 'group-2'), 'use', at(45))

    assert.equal(sessions.length, 2)
    assert.equal(sessions[0].status, 'completed')
    assert.equal(sessions[0].durationSeconds, 45)
    assert.equal(sessions[0].endReason, 'replaced')
    assert.equal(sessions[1].status, 'active')
})

test('a leave dispatched right after its join still closes the session', async() => {
    const sessions = useFakeDb()

    await Promise.all([
        startUsageSession('UDID-1', owner('a@example.com'), 'use', at(0)),
        finishUsageSession('UDID-1', 'leave', at(20))
    ])

    assert.equal(sessions.length, 1)
    assert.equal(sessions[0].status, 'completed')
})

test('usage seconds are clipped to the requested range', async() => {
    useFakeDb()

    await startUsageSession('UDID-1', owner('a@example.com'), 'use', at(0))
    await finishUsageSession('UDID-1', 'leave', at(100))

    const [session] = await getUsageSessions({from: at(40), to: at(200)})
    assert.equal(session.durationSeconds, 100)
    assert.equal(session.usageSeconds, 60)
})
