import {execFile, spawn} from 'node:child_process'
import {once} from 'node:events'
import {promisify} from 'node:util'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import router from '../../base-device/support/router.js'
import push from '../../base-device/support/push.js'
import {RebootMessage} from '../../../wire/wire.js'
import {reasonOf} from './util/app-install.js'

const run = promisify(execFile)

/** The provider ends this worker as soon as the simulator is gone, so the commands go on without it. */
async function restartSimulator(serial) {
    const commands = spawn('/bin/sh', ['-c', 'xcrun simctl shutdown "$1" && xcrun simctl boot "$1"', 'sh', serial], {
        detached: true,
        stdio: 'ignore'
    })
    const [code] = await once(commands, 'exit')
    if (code !== 0) {
        throw new Error('simctl could not restart the simulator')
    }
}

/**
 * @param {{serial: string, tv?: boolean, isSimulator?: boolean}} options
 */
async function restart({serial, tv, isSimulator}) {
    if (isSimulator) {
        await restartSimulator(serial)
        return
    }
    try {
        await run('xcrun', ['devicectl', 'device', 'reboot', '--device', serial], {timeout: 60000})
    }
    catch (/** @type {any} */ err) {
        const error = new Error(reasonOf(err.stderr?.trim() || err.message), {cause: err})
        if (tv) {
            throw error
        }
        // devicectl knows iOS 17 and later. This one takes every version, but only over USB, which no Apple TV has
        await run('idevicediagnostics', ['-u', serial, 'restart'], {timeout: 60000}).catch(() => {
            throw error
        })
    }
}

export default syrup.serial()
    .dependency(router)
    .dependency(push)
    .define((options, router, push) => {
        const log = logger.createLogger('device:plugins:reboot')
        router.on(RebootMessage, async(channel) => {
            log.important('Rebooting')
            const reply = wireutil.reply(options.serial)
            try {
                // TODO: Check real state of reboot
                await restart(options)
                push.send([channel, reply.okay()])
            }
            catch (/** @type {any} */ err) {
                log.error('Reboot failed: %s', err.cause?.message || err.message)
                push.send([channel, reply.fail(err.message)])
            }
        })
    })
