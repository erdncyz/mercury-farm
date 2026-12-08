// usage

import {deleteUsageSession} from '../../controllers/usage.js'

export function del(req, res) {
    return deleteUsageSession(req, res)
}
