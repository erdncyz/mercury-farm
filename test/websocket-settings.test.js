import assert from 'node:assert/strict'
import test from 'node:test'
import '../lib/db/api.js'
import userChanges from '../lib/db/handlers/user/index.js'
import {grantAdmin, revokeAdmin, updateUserSettings} from '../lib/db/models/user/model.js'
import {MERCURY_ADMIN_EMAIL} from '../lib/util/apiutil.js'
import {startFakeMongo} from './fakes/mongo.js'
import {startWebsocket} from './fakes/websocket.js'

const ADMIN = 'admin@example.com'
const AYSE = 'ayse@example.com'
const ANNOUNCEMENT = {data: 'Closed on Friday', activation: 'True', level: 'Warning'}

const saved = (t, settings) => {
    const {users} = startFakeMongo(t, {users: Object.entries(settings).map(([email, settings]) => ({email, settings, groups: {subscribed: []}}))})
    return () => Object.fromEntries(users.map(({email, settings}) => [email, settings]))
}

test('users save their own settings, and only an administrator those for everybody', async t => {
    const {emit} = await startWebsocket(t)
    const settings = saved(t, {[MERCURY_ADMIN_EMAIL]: {selectedLanguage: 'tr'}, [ADMIN]: {}, [AYSE]: {lastUsedDevice: 'pixel'}})

    await emit(AYSE, 'user.settings.update', {alertMessage: ANNOUNCEMENT, iosRuntimeSettings: {profile: 'quality'}, selectedLanguage: 'en'})
    assert.deepEqual(settings(), {
        [MERCURY_ADMIN_EMAIL]: {selectedLanguage: 'tr'}, [ADMIN]: {}, [AYSE]: {lastUsedDevice: 'pixel', selectedLanguage: 'en'}
    })

    await emit(ADMIN, 'user.settings.update', {alertMessage: ANNOUNCEMENT, selectedLanguage: 'en'})
    assert.deepEqual(settings()[MERCURY_ADMIN_EMAIL], {selectedLanguage: 'tr', alertMessage: ANNOUNCEMENT})
    assert.deepEqual(settings()[ADMIN], {selectedLanguage: 'en'})
})

test('of two settings that are saved at the same moment none is lost', async t => {
    const settings = saved(t, {[AYSE]: {selectedLanguage: 'tr'}})
    await Promise.all([updateUserSettings(AYSE, {lastUsedDevice: 'pixel'}), updateUserSettings(AYSE, {selectedLanguage: 'en'})])
    assert.deepEqual(settings()[AYSE], {selectedLanguage: 'en', lastUsedDevice: 'pixel'})
})

test('an open page loses the rights of an administrator with its user, and gets them the same way', async t => {
    const {sub, open} = await startWebsocket(t)
    const quotas = {allocated: {number: 5, duration: 5}, consumed: {number: 0, duration: 0}}
    const {users} = startFakeMongo(t, {users: [
        {email: MERCURY_ADMIN_EMAIL, settings: {}},
        ...[ADMIN, AYSE].map(email => ({email, name: email, settings: {}, groups: {subscribed: [], quotas}}))
    ]})
    userChanges.init({send() {}}, {send: ([channel, data]) => sub.emit('message', channel, data)})
    t.after(() => userChanges.init())

    const [admin, ayse] = [await open(ADMIN), await open(AYSE)]
    const announce = async(page, data) => {
        page.send('user.settings.update', {alertMessage: {...ANNOUNCEMENT, data}})
        page.send('tx.punch', data)
        await page.packet(`42["tx.punch","${data}"`)
        return users[0].settings.alertMessage?.data
    }
    assert.equal(await announce(admin, 'first'), 'first')
    assert.equal(await announce(ayse, 'second'), 'first')

    await revokeAdmin(ADMIN)
    await grantAdmin(AYSE)
    assert.equal(await announce(admin, 'third'), 'first')
    assert.equal(await announce(ayse, 'fourth'), 'fourth')
    assert.equal((await grantAdmin('nobody@example.com')), null)
})
