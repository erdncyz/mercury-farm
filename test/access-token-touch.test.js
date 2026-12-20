import test from 'node:test'
import assert from 'node:assert/strict'
import {touchAccessTokenThrottled} from '../lib/units/api/helpers/securityHandlers.js'

test('records access token use at most once a minute per token', async() => {
    const touched = []
    const touch = value => {
        touched.push(value)
        return Promise.resolve()
    }
    const start = 1_000_000
    assert.equal(touchAccessTokenThrottled('token-a', start, touch), true)
    assert.equal(touchAccessTokenThrottled('token-a', start + 30_000, touch), false)
    assert.equal(touchAccessTokenThrottled('token-b', start + 30_000, touch), true)
    assert.equal(touchAccessTokenThrottled('token-a', start + 61_000, touch), true)
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(touched, ['token-a', 'token-b', 'token-a'])
})

test('a failed write never fails the request', async() => {
    assert.equal(touchAccessTokenThrottled('token-c', 2_000_000, () => Promise.reject(new Error('db down'))), true)
    await new Promise(resolve => setImmediate(resolve))
})
