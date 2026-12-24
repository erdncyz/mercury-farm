import * as apiutil from '../../../util/apiutil.js'
import dbapi from '../../../db/api.js'
import {publishTeam} from '../../../util/apiutil.js'
import util from 'util'
import {v4 as uuidv4} from 'uuid'


async function getTeams(req, res) {
    const teams = await dbapi.getTeams()
    let response = []
    teams?.forEach((team) => {
        response.push(publishTeam(team))
    })
    apiutil.respond(res, 200, 'Teams Information', {teams: response})
}

/** Answers the request itself if there is no such team. */
async function findTeam(req, res) {
    const team = await dbapi.getTeamById(req.params.id)
    if (!team) {
        apiutil.respond(res, 400, 'Not Found')
    }
    return team
}

async function getTeamById(req, res) {
    const team = await findTeam(req, res)
    if (team) {
        apiutil.respond(res, 200, 'Team info', {team: publishTeam(team)})
    }
}

async function createTeam(req, res) {
    const teamName = req.body.name ?? 'New_team_' + util.format('%s', uuidv4()).replace(/-/g, '')
        
    let users = req.body.users
    let groups = req.body.groups

    if (!users) {
        users = []
    }
    if (!groups) {
        groups = []
    }

    const team = await dbapi.createTeam(teamName, groups, users)
    return apiutil.respond(res, 200, 'Team info (created)', {team: publishTeam(team)})
}

async function updateTeam(req, res) {
    return groupBulkOperations(req, res, 'update')
}

async function removeFromTeam(req, res) {
    return groupBulkOperations(req, res, 'delete')
}

async function groupBulkOperations(req, res, operation) {
    const teamId = req.params.id
    let users = req.body.users
    let groups = req.body.groups
    let name = req.body.name

    if (!await findTeam(req, res)) {
        return
    }

    if (!users) {
        users = []
    }
    if (!groups) {
        groups = []
    }

    if (operation === 'update') {
        for (const user of users) {
            await dbapi.addUserToTeam(teamId, user)
        }
        for (const group of groups) {
            await dbapi.addGroupToTeam(teamId, group)
        }
    }
    if (operation === 'delete') {
        await dbapi.removeUsersFromTeam(teamId, users)
        await dbapi.removeGroupsFromTeam(teamId, groups)
    }

    if (name) {
        await dbapi.updateTeamName(teamId, name)
    }

    return getTeamById(req, res)
}

async function removeUserFromTeam(req, res) {
    const teamId = req.params.id
    const email = req.params.email

    if (await findTeam(req, res)) {
        await dbapi.removeUserFromTeam(teamId, email)
        await getTeamById(req, res)
    }
}

async function removeGroupFromTeam(req, res) {
    const teamId = req.params.id
    const group = req.params.group

    if (await findTeam(req, res)) {
        await dbapi.removeGroupFromTeam(teamId, group)
        await getTeamById(req, res)
    }
}

async function getUserTeams(req, res) {
    const email = req.params.email

    const teams = await dbapi.getTeamsByUser(email)
    let response = []
    teams?.forEach((team) => {
        response.push(publishTeam(team))
    })
    apiutil.respond(res, 200, 'User team info', {teams: response})
}

async function getGroupsTeams(req, res) {
    const group = req.params.id
    const teams = await dbapi.getTeamsByGroup(group)
    let response = []
    teams?.forEach((team) => {
        response.push(publishTeam(team))
    })
    apiutil.respond(res, 200, 'Groups team info', {teams: response})
}

async function deleteTeam(req, res) {
    if (await findTeam(req, res)) {
        await dbapi.deleteTeam(req.params.id)
        apiutil.respond(res, 200, 'Team deleted')
    }
}

export {getTeams, getTeamById, createTeam, updateTeam, removeFromTeam, removeUserFromTeam, removeGroupFromTeam, getUserTeams, getGroupsTeams, deleteTeam}
export default {
    getTeams: getTeams,
    getTeamById: getTeamById,
    createTeam: createTeam,
    updateTeam: updateTeam,
    removeFromTeam: removeFromTeam,
    removeUserFromTeam: removeUserFromTeam,
    removeGroupFromTeam: removeGroupFromTeam,
    getUserTeams: getUserTeams,
    getGroupsTeams: getGroupsTeams,
    deleteTeam: deleteTeam,
}
