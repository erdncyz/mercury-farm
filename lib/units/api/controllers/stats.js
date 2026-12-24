import * as apiutil from '../../../util/apiutil.js'
import dbapi from '../../../db/api.js'
function writeStats(req, res) {
    const user = req.user.name
    const serial = req.query.serial
    const action = req.query.action
    dbapi.sendEvent(user, serial, action)
        .then((r) => {
            // @ts-ignore
            apiutil.respond(res, 200, r)
        })
        .catch(err => {
            apiutil.internalError(res, 'Failed to write stats', err)
        })
}
export {writeStats}
export default {
    writeStats: writeStats
}
