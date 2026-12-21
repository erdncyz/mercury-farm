import assert from 'node:assert/strict'
import test from 'node:test'
import {staticCacheControl} from '../lib/units/app/static-cache.js'

const dist = '/app/ui/dist'

test('never caches the page itself, so a new release is picked up at once', () => {
    assert.equal(staticCacheControl(`${dist}/index.html`), 'no-store, no-cache, must-revalidate, private')
})

test('keeps hashed build files for a year', () => {
    assert.equal(staticCacheControl(`${dist}/assets/main-d_K9a_e-.js`), 'public, max-age=31536000, immutable')
})

test('keeps device pictures and translations for a day', () => {
    const day = 'public, max-age=86400, stale-while-revalidate=604800'
    assert.equal(staticCacheControl(`${dist}/devices/iphone-17.webp`), day)
    assert.equal(staticCacheControl(`${dist}/devices/defaults/iphone.svg`), day)
    assert.equal(staticCacheControl(`${dist}/locales/tr/translation.json`), day)
})

test('leaves other files to the default', () => {
    assert.equal(staticCacheControl(`${dist}/favicon.ico`), null)
})
