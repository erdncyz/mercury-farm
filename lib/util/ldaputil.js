import util from 'util'
import ldap from 'ldapjs'
import Promise from 'bluebird'
import apiutil from './apiutil.js'
import logger from './logger.js'

const log = logger.createLogger('util:ldaputil')

// A server that is switched off does not refuse the connection. Without a limit,
// a login waits until the operating system gives up, which can take minutes.
const CONNECT_TIMEOUT = 10000

function InvalidCredentialsError(user) {
    Error.call(this, util.format('Invalid credentials for user "%s"', user))
    this.name = 'InvalidCredentialsError'
    this.user = user
    Error.captureStackTrace(this, InvalidCredentialsError)
}
util.inherits(InvalidCredentialsError, Error)
export const login = function(options, username, password) {
    function tryConnect() {
        var resolver = Promise.defer()
        var client = ldap.createClient({
            url: options.url,
            timeout: options.timeout,
            connectTimeout: Math.max(options.timeout, CONNECT_TIMEOUT),
            maxConnections: 1,
            ...(options.tlsCa && {tlsOptions: {ca: [certificateAuthority(options.tlsCa)]}})
        })
        // Without a listener, a failed connection (unreachable server, untrusted
        // certificate) is an unhandled 'error' event that stops the auth unit.
        function connectionFailed(err) {
            log.error('LDAP connection to %s failed: %s', options.url, err.message)
            resolver.reject(err)
        }
        client.on('error', connectionFailed)
        client.on('connectTimeout', connectionFailed)
        if (options.bind.dn) {
            client.bind(options.bind.dn, options.bind.credentials, function(err) {
                if (err) {
                    resolver.reject(err)
                }
                else {
                    resolver.resolve(client)
                }
            })
        }
        else {
            // A search sent before this is queued, and nothing answers the queue
            // when the connection fails.
            client.once('connect', function() {
                resolver.resolve(client)
            })
        }
        return resolver.promise
    }
    function tryFind(client) {
        var resolver = Promise.defer()
        var query = {
            scope: options.search.scope,
            filter: new ldap.AndFilter({
                filters: [
                    new ldap.EqualityFilter({
                        attribute: 'objectClass',
                        value: options.search.objectClass
                    }),
                    new ldap.EqualityFilter({
                        attribute: options.search.field,
                        value: username
                    })
                ]
            })
        }
        if (options.search.filter) {
            var parsedFilter = ldap.parseFilter(options.search.filter)
            query.filter.filters.push(parsedFilter)
        }
        client.search(options.search.dn, query, function(err, search) {
            if (err) {
                return resolver.reject(err)
            }
            function entryListener(entry) {
                resolver.resolve(entry)
            }
            function endListener() {
                resolver.reject(new InvalidCredentialsError(username))
            }
            function errorListener(err) {
                resolver.reject(err)
            }
            search.on('searchEntry', entryListener)
            search.on('end', endListener)
            search.on('error', errorListener)
            resolver.promise.finally(function() {
                search.removeListener('searchEntry', entryListener)
                search.removeListener('end', endListener)
                search.removeListener('error', errorListener)
            })
        })
        return resolver.promise
    }
    function findUserGroups(client, userDN) {
        return new Promise((resolve) => {
            const groups = []

            try {
                const groupFilter = new ldap.OrFilter({
                    filters: [
                        new ldap.EqualityFilter({
                            attribute: 'member',
                            value: userDN
                        }),
                        new ldap.EqualityFilter({
                            attribute: 'uniqueMember',
                            value: userDN
                        })
                    ]
                })

                const rootDN = options.search.dn.split(',').reduce((result, part) => {
                    if (part.toLowerCase().startsWith('dc=')) {
                        result.push(part)
                    }
                    return result
                }, []).join(',')

                const groupsSearchBase = rootDN || options.search.dn
                const groupQuery = {
                    scope: 'sub',
                    filter: groupFilter
                }

                client.search(groupsSearchBase, groupQuery, function(err, search) {
                    if (err) {
                        resolve([])
                        return
                    }

                    search.on('searchEntry', entry => groups.push(entry.object.dn))
                    search.on('end', () => resolve(groups))
                    search.on('error', () => resolve(groups))
                })
            }
            catch (err) {
                resolve(groups)
            }
        })
    }
    function tryBind(client, entry) {
        return new Promise(function(resolve, reject) {
            client.bind(entry.object.dn, password, async(err) => {
                if (err) {
                    // Without an answer, nobody has said that the password is wrong.
                    const unanswered = err instanceof ldap.TimeoutError || err instanceof ldap.ConnectionError
                    reject(unanswered ? err : new InvalidCredentialsError(username))
                    return
                }

                try {
                    const groups = await findUserGroups(client, entry.object.dn)
                    resolve({...entry.object, memberOf: groups})
                }
                catch (err) {
                    resolve(entry.object)
                }
            })
        })
    }
    return tryConnect().then((client) => tryFind(client)
        .then(function(entry) {
            return tryBind(client, entry)
        })
        .then(function(userWithGroups) {
            if (!userWithGroups.memberOf && userWithGroups.groups) {
                userWithGroups.memberOf = userWithGroups.groups
                delete userWithGroups.groups
            }
            return userWithGroups
        })
        .finally(function() {
            client.unbind()
        }))
}
// Accepts the PEM text itself or the PEM encoded as base64, which keeps the
// certificate on one line in variables.env.
export const certificateAuthority = function(value) {
    const text = String(value).trim()
    const pem = text.includes('-----BEGIN') ? text : Buffer.from(text, 'base64').toString('utf8')
    if (!pem.includes('-----BEGIN CERTIFICATE-----')) {
        throw new Error('The LDAP CA is not a PEM certificate')
    }
    return pem
}

const attributeValues = function(value) {
    if (value === null || typeof value === 'undefined') {
        return []
    }
    return (Array.isArray(value) ? value : [value]).map(item => String(item).toLowerCase())
}

// True when the signed-in user's username (the search field), display name or
// email is in the comma-separated admin list.
export const isAdminUser = function(user, adminUsers, searchField, userEmail) {
    const admins = String(adminUsers || '')
        .split(',')
        .map(item => item.trim().toLowerCase())
        .filter(Boolean)
    if (!admins.length) {
        return false
    }
    const identities = [
        ...attributeValues(searchField && user[searchField]),
        ...attributeValues(userEmail)
    ]
    return identities.some(identity => admins.includes(identity))
}

export const email = function(user) {
    const userEmail = user.mail || user.email || user.userPrincipalName
    if (userEmail) {
        return userEmail
    }

    log.warn(
        'The LDAP user has no specified email. A new email has been made up, but this is not recommended behavior.'
    )

    // If an LDAP user does not have a mail, we try to make one up.
    // A unique email must be specified for all users.
    let username

    if (user.uid) {
        username = Array.isArray(user.uid) ? user.uid[user.uid.length - 1] : user.uid
    }
    else if (user.cn) {
        username = Array.isArray(user.cn) ? user.cn[user.cn.length - 1] : user.cn
    }
    else {
        const dnMatch = (user.dn || '').match(/cn=([^,]+)/i)
        username = dnMatch ? dnMatch[1] : Math.random().toString(20).substring(2, 8)
    }

    return `${username}@ldap.ru`
}

export const determinePrivilege = function(user, privilegeMapping, email = 'unknown') {
    if (!privilegeMapping || !Object.keys(privilegeMapping)?.length || !user.memberOf) {
        return apiutil.USER
    }

    const memberOf = Array.isArray(user.memberOf) ? user.memberOf : [user.memberOf]
    log.info('User "%s" is member of [ %s ]', email, memberOf.join(' , '))

    for (const dn of memberOf) {
        const cnMatch = dn.match(/cn=([^,]+)/i)
        const groupCN = cnMatch ? cnMatch[1].toLowerCase() : ''

        if (groupCN && privilegeMapping[groupCN]) {
            log.info('User "%s" is member of "%s" - set privilege to "%s"', email, groupCN, privilegeMapping[groupCN])
            return privilegeMapping[groupCN]
        }
    }

    return apiutil.USER
}

export {InvalidCredentialsError}
