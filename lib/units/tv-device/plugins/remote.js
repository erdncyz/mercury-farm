import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import {
    CopyMessage, DashboardOpenMessage, KeyDownMessage, KeyPressMessage, KeyUpMessage, PasteMessage, StoreOpenMessage,
    TouchDownMessage, TypeMessage
} from '../../../wire/wire.js'
import push from '../../base-device/support/push.js'
import router from '../../base-device/support/router.js'
import {tvKeyAt} from '../../ios-device/plugins/wda/tv-remote.js'
import {createAnswer} from '../support/messages.js'
import screen from './screen.js'
import tv from './tv.js'

/** The remote of the TV, from the control page, the browser's keyboard and the API. */
export default syrup.serial()
    .dependency(router)
    .dependency(push)
    .dependency(tv)
    .dependency(screen)
    .define((options, router, push, {input}, screen) => {
        const log = logger.createLogger('tv-device:plugins:remote')
        const answer = createAnswer({serial: options.serial, push, log})

        // The page does not wait for these, so the log is the only place for what went wrong.
        const follow = sent => sent.then(screen.hurry, error => log.warn('The TV did not take the input: %s', error.message))

        router
            .on(KeyPressMessage, (channel, {key}) => follow(input.press(key)))
            .on(KeyDownMessage, (channel, {key}) => follow(input.keyDown(key)))
            .on(KeyUpMessage, (channel, {key}) => input.keyUp(key))
            .on(TypeMessage, (channel, {text}) => follow(input.type(text)))
            .on(TouchDownMessage, (channel, {contact, x, y}) => {
                // The size tvKeyAt() counts in.
                if (contact === 0) {
                    follow(input.press(tvKeyAt(x * 1920, y * 1080)))
                }
            })
            .on(DashboardOpenMessage, () => follow(input.press('settings')))
            .on(StoreOpenMessage, channel => answer(channel, 'Opening the store', () => input.press('store')))
            .on(PasteMessage, (channel, {text}) => answer(channel, 'Typing the text', async() => {
                await input.type(text)
                screen.hurry()
            }))
            .on(CopyMessage, channel => answer(channel, 'Reading the clipboard', () => {
                throw new Error('This TV has no clipboard to read')
            }))
    })
