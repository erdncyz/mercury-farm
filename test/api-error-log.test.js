import assert from 'node:assert/strict'
import test from 'node:test'
import UsageModel from '../lib/db/models/usage/index.js'
import {deleteUsageSession} from '../lib/units/api/controllers/usage.js'
import * as apiutil from '../lib/util/apiutil.js'
import logger from '../lib/util/logger.js'

const problems = []
logger.on('entry', entry => entry.priority >= logger.Level.WARNING && problems.push(entry))

/** The answer to a request and what the log says about it. */
const run = async handle => {
    problems.length = 0
    const answer = {}
    await handle({
        setHeader() {},
        status(code) {
            answer.status = code
            return this
        },
        json(body) {
            answer.body = body
        }
    })
    assert.deepEqual(answer, {status: 500, body: {success: false, description: 'Internal Server Error'}})
    assert.equal(problems.length, 1, 'one failure is one entry in the log')
    return problems[0]
}

test('the log says why a request failed, where, and with which stack', async t => {
    t.mock.method(UsageModel, 'getUsageSession', async() => {
        throw new Error('connect ECONNREFUSED 10.0.0.5:27017')
    })
    const entry = await run(res => deleteUsageSession({params: {id: '1'}}, res))
    assert.equal(entry.message, 'Failed to delete usage session: Error: connect ECONNREFUSED 10.0.0.5:27017')
    assert.match(entry.origin, /^lib\/units\/api\/controllers\/usage\.js:\d+$/)
    assert.match(entry.details, /^Error: connect ECONNREFUSED[^]*\n +at .*test\/api-error-log\.test\.js/)
})

test('a reason that is no error object is readable too', async() => {
    for (const [reason, text] of [
        ['busy', 'busy'],
        [{matchedCount: 0, locked: true}, '{ matchedCount: 0, locked: true }'],
        [undefined, 'undefined']
    ]) {
        const entry = await run(res => apiutil.internalError(res, 'Failed to lock 100% of it', reason))
        assert.equal(entry.message, `Failed to lock 100% of it: ${text}`)
    }
})
