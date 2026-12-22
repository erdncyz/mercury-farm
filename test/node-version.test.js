import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

// Docker, CI (.nvmrc) and the Node.js Mercury installs on Mac hosts must be the
// same release, so the tested Node is the one the iOS provider runs on.
test('Docker, .nvmrc, engines and the host Node.js agree', () => {
    const pinned = read('.nvmrc').trim()
    const host = read('scripts/node-runtime.sh').match(/^NODE_VERSION="([^"]+)"/m)?.[1]
    const images = [...read('Dockerfile').matchAll(/^FROM node:([\d.]+)-/gm)].map(match => match[1])
    const major = pinned.split('.')[0]

    assert.equal(host, pinned)
    assert.ok(images.length > 0)
    for (const image of images) {
        assert.equal(image, pinned)
    }
    assert.match(JSON.parse(read('package.json')).engines.node, new RegExp(`^>=${major}\\.\\d+\\.\\d+ <${Number(major) + 1}$`))
})
