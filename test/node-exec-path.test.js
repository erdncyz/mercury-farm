import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {resolveNodeExecPath} from '../lib/util/node-exec-path.js'

test('falls back to node on PATH after the running binary is removed by an upgrade', t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'node-exec-path-'))
    t.after(() => fs.rmSync(root, {recursive: true, force: true}))
    const removed = path.join(root, 'Cellar/node/26.7.0/bin/node')
    const binDir = path.join(root, 'bin')
    const current = path.join(binDir, 'node')
    fs.mkdirSync(binDir)
    fs.writeFileSync(current, '')
    fs.chmodSync(current, 0o755)

    const resolved = resolveNodeExecPath({
        execPath: removed,
        envPath: [path.join(root, 'missing'), binDir].join(path.delimiter)
    })

    assert.equal(resolved, current)
})

test('keeps the running binary while it still exists', () => {
    const resolved = resolveNodeExecPath({
        execPath: '/opt/node/bin/node',
        envPath: '/usr/local/bin',
        exists: file => file === '/opt/node/bin/node' || file === '/usr/local/bin/node'
    })

    assert.equal(resolved, '/opt/node/bin/node')
})

test('returns the original path when no replacement is found', () => {
    const resolved = resolveNodeExecPath({
        execPath: '/gone/bin/node',
        envPath: '/usr/bin',
        exists: () => false
    })

    assert.equal(resolved, '/gone/bin/node')
})
