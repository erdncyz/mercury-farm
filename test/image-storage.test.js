import assert from 'node:assert/strict'
import {once} from 'node:events'
import {mkdtemp, rm} from 'node:fs/promises'
import http from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import dbapi from '../lib/db/api.js'
import db from '../lib/db/index.js'
import imageUnit from '../lib/units/storage/plugins/image/index.js'
import storageUnit from '../lib/units/storage/temp.js'
import {encode} from '../lib/util/jwtutil.js'
import {freePort} from './fakes/ports.js'

const secret = 'only for this test'
const common = {ssid: 'ssid', secret}
const authorization = `Bearer ${encode({payload: {email: 'ada@mercury.example', name: 'Ada'}, secret})}`

/** The real units for files and for pictures, with one user in place of the database. */
const startUnits = async t => {
    const saveDir = await mkdtemp(join(tmpdir(), 'image-storage-'))
    t.mock.method(db, 'connect', async() => {})
    t.mock.method(dbapi, 'loadUser', async email => ({email, privilege: 'user'}))
    const {setInterval} = globalThis
    t.mock.method(globalThis, 'setInterval', (...args) => setInterval(...args).unref())
    const servers = []
    const createServer = http.createServer.bind(http)
    t.mock.method(http, 'createServer', (...args) => {
        servers.push(createServer(...args))
        return servers.at(-1)
    })
    t.after(async() => {
        for (const server of servers) {
            server.close()
            server.closeAllConnections()
        }
        await rm(saveDir, {recursive: true, force: true})
    })
    const start = async run => {
        await run()
        const server = servers.at(-1)
        await (server.listening || once(server, 'listening'))
        return `http://127.0.0.1:${server.address().port}/`
    }
    const storageUrl = await start(async() => storageUnit({...common, port: await freePort(), saveDir, maxFileSize: 1e7}))
    const imageUrl = await start(async() => imageUnit({...common, port: await freePort(), concurrency: 1, storageUrl}))
    return {
        upload: async(data, filename, type) => {
            const body = new FormData()
            body.append('file', new Blob([data], {type}), filename)
            const response = await fetch(`${storageUrl}s/upload/image`, {method: 'POST', body, headers: {authorization}})
            return (await response.json()).resources.file.href
        },
        get: (path, headers = {authorization}) => fetch(new URL(path, imageUrl), {headers})
    }
}

/** Its left half is red, its right half blue. */
const makePicture = (width, height) => sharp({create: {width, height, channels: 3, background: 'red'}})
    .composite([{input: {create: {width: width / 2, height, channels: 3, background: 'blue'}}, left: width / 2, top: 0}])

const sizeOf = async response => {
    const {format, width, height} = await sharp(await response.arrayBuffer()).metadata()
    return `${format} ${width}x${height}`
}

test('a picture comes back as it was uploaded', async t => {
    const {upload, get} = await startUnits(t)
    const picture = await makePicture(40, 20).png().toBuffer()
    const href = await upload(picture, 'phone-1.png', 'image/png')
    assert.match(href, /^\/s\/image\//)
    const response = await get(href)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'image/png')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), picture)

    const saved = await get(`${href}?download`)
    assert.equal(saved.headers.get('content-disposition'), `attachment; filename=${href.split('/').at(-1)}`)
})

test('a crop size makes a picture smaller and cuts off what is left over', async t => {
    const {upload, get} = await startUnits(t)
    const href = await upload(await makePicture(400, 200).jpeg().toBuffer(), 'phone-1.jpg', 'image/jpeg')
    for (const [crop, size] of Object.entries({
        '100x': 'jpeg 100x50',
        x100: 'jpeg 200x100',
        '100x100': 'jpeg 100x100',
        // Larger than the picture: it stays as it is.
        '1000x': 'jpeg 400x200'
    })) {
        const response = await get(`${href}?crop=${crop}`)
        assert.equal(response.headers.get('content-type'), 'image/jpeg', crop)
        assert.equal(await sizeOf(response), size, crop)
    }
    for (const [query, color] of [['', 'red'], ['&gravity=west', 'red'], ['&gravity=east', 'blue']]) {
        const picture = await (await get(`${href}?crop=50x100${query}`)).arrayBuffer()
        const {channels: [red, , blue]} = await sharp(picture).stats()
        assert.equal(red.mean > blue.mean ? 'red' : 'blue', color, query)
    }
})

test('a picture that the camera took sideways stands upright', async t => {
    const {upload, get} = await startUnits(t)
    const sideways = await makePicture(400, 200).withMetadata({orientation: 6}).jpeg().toBuffer()
    const href = await upload(sideways, 'phone-1.jpg', 'image/jpeg')
    assert.equal(await sizeOf(await get(`${href}?crop=100x`)), 'jpeg 100x200')
})

test('what is no picture, is gone or belongs to somebody else gives an error, and the next picture still comes', async t => {
    const {upload, get} = await startUnits(t)
    const href = await upload(await makePicture(40, 20).png().toBuffer(), 'phone-1.png', 'image/png')
    const text = await upload('no picture', 'phone-2.png', 'image/png')
    for (const response of [
        await get(`${text}?crop=10x`),
        await get('/s/image/00000000-0000-0000-0000-000000000000/phone-1.png'),
        await get(`${href}?crop=10x`, {})
    ]) {
        assert.equal(response.status, 500)
        assert.deepEqual(await response.json(), {success: false})
    }
    // One picture is made at a time here: an error must not keep that place.
    assert.equal(await sizeOf(await get(`${href}?crop=10x`)), 'png 10x5')
})
