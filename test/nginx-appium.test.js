import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

const conf = fs.readFileSync(new URL('../scripts/nginx.conf', import.meta.url), 'utf8')

test('nginx keeps its connections to Appium open and tries again when one does not open', () => {
    const [, upstream] = conf.match(/\n {2}upstream appium \{\n([\s\S]*?)\n {2}\}/)
    const [, location] = conf.match(/\n {4}location ~ \^\/\(appium.*\n([\s\S]*?)\n {4}\}/)

    // With a new connection for each command, Docker Desktop left some of them unanswered for a minute.
    assert.match(upstream, /keepalive \d+;/)
    assert.match(location, /proxy_pass http:\/\/appium;/)
    assert.match(location, /proxy_http_version 1\.1;/)
    assert.match(location, /proxy_set_header Connection "";/)

    // nginx tries again only while there is another server in the list.
    assert.equal(upstream.match(/server host\.docker\.internal:4723 /g).length, 2)
    assert.match(location, /proxy_connect_timeout [1-5]s;/)
    assert.match(location, /proxy_next_upstream error timeout;/)
})
