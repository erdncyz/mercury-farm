import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

const compose = fs.readFileSync(new URL('../docker-compose-macos.yaml', import.meta.url), 'utf8')

// After a restart of the Mac, Docker starts only the services with a restart policy again.
// The three others do their work once, before the rest starts.
test('every service that keeps running comes back after a restart of Docker', () => {
    const services = compose.slice(compose.indexOf('\nservices:'), compose.indexOf('\nvolumes:'))
    const stayOff = services.split(/^ {4}(?=[\w-]+:$)/m).slice(1)
        .filter(service => !/^ {8}restart: unless-stopped$/m.test(service))
        .map(service => service.slice(0, service.indexOf(':')))

    assert.deepEqual(stayOff, ['mercury-mongosetup', 'mercury-migrate', 'mercury-ssl'])
})
