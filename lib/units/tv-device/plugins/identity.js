import syrup from '@devicefarmer/stf-syrup'
import wireutil from '../../../wire/util.js'
import {ProbeMessage} from '../../../wire/wire.js'
import push from '../../base-device/support/push.js'
import router from '../../base-device/support/router.js'
import urlformat from '../../base-device/support/urlformat.js'
import {describeTv} from '../support/messages.js'
import tv from './tv.js'

export default syrup.serial()
    .dependency(push)
    .dependency(router)
    .dependency(urlformat)
    .dependency(tv)
    .define((options, push, router, urlformat, tv) => {
        router.on(ProbeMessage, () => {
            const {identity} = tv.driver
            if (identity) {
                const url = urlformat(options.screenWsUrlPattern, options.screenPort)
                describeTv(identity, url).forEach(message => push.send([wireutil.global, message]))
            }
        })
    })
