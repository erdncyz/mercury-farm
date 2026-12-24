import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

const read = name => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')
const page = read('scripts/starting.html')

// Runs the script of the page. `answers` holds what nginx says to each address it asks.
function open({answers = {}, stored = {}, language = 'en-US'} = {}) {
    const elements = {}
    const timers = []
    const location = {reloads: 0, reload: () => location.reloads++}
    const documentElement = {dataset: {}}

    vm.runInNewContext(page.match(/<script>([\s\S]*)<\/script>/)[1], {
        document: {documentElement, getElementById: id => elements[id] ??= {hidden: true}},
        fetch: async(address) => ({status: answers[address]}),
        localStorage: {getItem: key => stored[key] ?? null},
        location,
        matchMedia: () => ({matches: false}),
        navigator: {language},
        setTimeout: (callback, delay) => timers.push({callback, delay})
    })

    // Lets the time until the next look pass.
    const look = async() => {
        await timers.splice(timers.findIndex(({delay}) => delay < 10000), 1)[0].callback()
    }
    return {documentElement, elements, location, look, timers}
}

test('the starting page opens Mercury once the page, its data and the sign-in all answer', async() => {
    const answers = {'/': 502, '/api/': 502, '/auth/': 502}
    const {location, look, timers} = open({answers})

    await look()
    answers['/'] = 200
    await look()
    answers['/auth/'] = 404
    await look()
    assert.equal(location.reloads, 0)

    // Without a login the API refuses, so it is there.
    answers['/api/'] = 401
    await look()
    assert.equal(location.reloads, 1)
    assert.ok(timers.every(({delay}) => delay > 10000), 'it does not ask again')
})

test('the starting page follows the language and the theme chosen in Mercury', () => {
    const turkish = open({stored: {i18nextLng: 'tr', theme: 'light'}})
    assert.equal(turkish.documentElement.lang, 'tr')
    assert.equal(turkish.elements.title.innerHTML, 'Mercury başlıyor…')
    assert.equal(turkish.documentElement.dataset.theme, 'light')

    const english = open({stored: {i18nextLng: 'en'}, language: 'tr-TR'})
    assert.equal(english.elements.title, undefined, 'the page is written in English')
    assert.equal(english.documentElement.dataset.theme, 'dark')
})

test('nginx gives the starting page to people and leaves programs their plain answer', () => {
    const locations = [...read('scripts/nginx.conf').matchAll(/\n {4}location (.+) \{\n([\s\S]*?)\n {4}\}/g)]
    const withPage = locations.filter(([, , body]) => body.includes('error_page 502 503 504 /starting.html;'))

    assert.deepEqual(withPage.map(([, path]) => path), ['= /auth', '/auth/', '/'])
    assert.match(read('docker-compose-macos.yaml'), /\.\/scripts\/starting\.html:\/usr\/share\/nginx\/html\/starting\.html:ro/)
})
