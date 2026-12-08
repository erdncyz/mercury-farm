// usage

import {getUsage, deleteUsageSessions} from '../controllers/usage.js'

export function get(req, res) {
    return getUsage(req, res)
}

export function del(req, res) {
    return deleteUsageSessions(req, res)
}
