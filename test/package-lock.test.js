import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'

test('every package gets the versions that it needs', async() => {
    // `npm install <package>` can write a version that another package does not accept, and says nothing about it.
    const check = promisify(execFile)('npm', ['ls', '--all', '--package-lock-only'], {
        cwd: fileURLToPath(new URL('../', import.meta.url)), maxBuffer: 2 ** 26
    })
    const {stderr} = await check.catch(error => error)
    assert.doesNotMatch(stderr, /npm error (invalid|missing):.*/)
})
