import fs from 'node:fs'
import {stat} from 'node:fs/promises'
import path from 'node:path'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../util/logger.js'
import wireutil from '../../../wire/util.js'
import router from '../../base-device/support/router.js'
import push from '../../base-device/support/push.js'
import storage from '../../base-device/support/storage.js'
import {FileSystemGetMessage, FileSystemListMessage} from '../../../wire/wire.js'
import {SimulatorFiles} from './util/simulator-files.js'

/** The Files tab. Only simulators have one: iOS shows a computer no more than photos and shared documents. */
export default syrup.serial()
    .dependency(router)
    .dependency(push)
    .dependency(storage)
    .define((options, router, push, storage) => {
        const log = logger.createLogger('device:plugins:filesystem')
        const reply = wireutil.reply(options.serial)
        const files = new SimulatorFiles(options.serial)

        const answer = (type, what, pathOf, action) => router.on(type, async(channel, message) => {
            try {
                if (!options.isSimulator) {
                    throw new Error('Only simulators show their files')
                }
                push.send([channel, reply.okay('success', await action(message))])
            }
            catch (/** @type {any} */ error) {
                log.warn('Unable to %s "%s": %s', what, pathOf(message), error)
                push.send([channel, reply.fail(error.message)])
            }
        })

        answer(FileSystemListMessage, 'list directory', ({dir}) => dir, ({dir}) => files.list(dir))

        answer(FileSystemGetMessage, 'retrieve', ({file}) => file, async({file, jwt}) => {
            const source = await files.locate(file)
            if (!(await stat(source)).isFile()) {
                throw new Error('This is not a file')
            }
            log.info('Retrieving file "%s"', file)
            return storage.store('blob', fs.createReadStream(source), {
                filename: path.basename(file),
                contentType: 'application/octet-stream',
                jwt
            })
        })
    })
