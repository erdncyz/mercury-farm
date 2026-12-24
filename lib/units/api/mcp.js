import express from 'express'
import {toNodeHandler} from '@modelcontextprotocol/node'
import {
    McpServer,
    WebStandardStreamableHTTPServerTransport,
    createMcpHandler,
    isLegacyRequest
} from '@modelcontextprotocol/server'
import {z} from 'zod'

const createRouter = express.Router
const ADMIN = 'admin'
const READ_ONLY = {readOnlyHint: true, destructiveHint: false, openWorldHint: false}
const WRITE = {readOnlyHint: false, destructiveHint: false, openWorldHint: false}
const DESTRUCTIVE = {readOnlyHint: false, destructiveHint: true, openWorldHint: false}

export class MercuryApiError extends Error {
    constructor(status, message) {
        super(message)
        this.status = status
    }
}

function jsonRpcError(res, status, message) {
    res.status(status).json({jsonrpc: '2.0', error: {code: -32000, message}, id: null})
}

export function deviceState(device) {
    if (!device.present) {
        return 'offline'
    }
    if (device.owner) {
        return device.using ? 'in_use_by_you' : 'in_use'
    }
    return device.ready ? 'available' : 'preparing'
}

export function summarizeDevice(device) {
    return {
        serial: device.serial,
        name: device.marketName || device.name || device.model || null,
        manufacturer: device.manufacturer || null,
        model: device.model || null,
        platform: device.platform || null,
        version: device.version || null,
        sdk: device.sdk || null,
        abi: device.abi || null,
        state: deviceState(device),
        owner: device.owner?.email || null,
        usage: device.usage || null,
        battery: device.battery?.level ?? null,
        provider: device.provider?.name || null,
        group: device.group?.name || null,
        notes: device.notes || null
    }
}

function matchesQuery(device, query) {
    const needle = query.toLowerCase()
    return ['serial', 'name', 'marketName', 'manufacturer', 'model', 'product']
        .some(field => String(device[field] || '').toLowerCase().includes(needle))
}

// Mirrors the capabilities documented in docs/appium-integration.md.
function sessionOptions(platform, capabilities) {
    return {
        platform,
        capabilities,
        session: {action: 'create', platform, capabilities: JSON.stringify(capabilities)}
    }
}

export function appiumConnection(platform, remoteConnectUrl, serial = '') {
    if (!remoteConnectUrl) {
        return null
    }
    const type = String(platform || '').toLowerCase()
    if (type === 'android') {
        if (!/^(?:[a-z0-9_.-]+|\[[a-f0-9:]+\]):[0-9]{1,5}$/i.test(remoteConnectUrl)) {
            throw new Error('Remote ADB endpoint unavailable. Check the provider port mapping before starting Appium.')
        }
        return {
            setup: [`adb connect ${remoteConnectUrl}`, `adb -s ${remoteConnectUrl} get-state`,
                `adb -s ${remoteConnectUrl} shell echo mercury-ready`],
            note: 'Run setup on the Appium host. Require state "device" and shell output "mercury-ready" before ' +
                'creating a session. Right after adb connect the state can be unauthorized or offline for a moment: ' +
                'ask again for up to 10 seconds. If it stays unauthorized, register ~/.android/adbkey.pub in ' +
                'Settings > Keys > ADB keys. If it stays offline, disconnect only this endpoint and retry setup once. ' +
                'On timeout report the failing step.',
            ...sessionOptions('android', {
                platformName: 'Android',
                'appium:automationName': 'UiAutomator2',
                'appium:udid': remoteConnectUrl,
                'appium:newCommandTimeout': 300,
                'appium:noReset': true
            })
        }
    }
    if (type === 'ios' || type === 'tvos') {
        const wdaUrl = /^https?:\/\//.test(remoteConnectUrl) ? remoteConnectUrl : `http://${remoteConnectUrl}`
        return {
            setup: [],
            statusUrl: wdaUrl.replace(/\/+$/, '') + '/status',
            note: 'From the Appium host, GET statusUrl with a 5-second timeout before creating a session. ' +
                'Require a successful WDA response with value.ready=true. On failure report the status or timeout. ' +
                'Mercury manages WebDriverAgent. Do not rebuild or restart it.',
            ...sessionOptions('ios', {
                platformName: type === 'tvos' ? 'tvOS' : 'iOS',
                'appium:automationName': 'XCUITest',
                'appium:webDriverAgentUrl': wdaUrl,
                // XCUITest resolves the target device before attaching to the WDA proxy.
                ...(serial ? {'appium:udid': serial} : {}),
                'appium:useNewWDA': false,
                'appium:newCommandTimeout': 300,
                'appium:noReset': true
            })
        }
    }
    return null
}

function isSet(value) {
    return value !== null && typeof value !== 'undefined' && value !== ''
}

function createApiClient({apiBaseUrl, token}) {
    return async function callApi(method, path, {query = {}, body = null} = {}) {
        const url = new URL(`${apiBaseUrl}${path}`)
        for (const [key, value] of Object.entries(query)) {
            if (isSet(value)) {
                url.searchParams.set(key, String(value))
            }
        }
        const headers = {authorization: `Bearer ${token}`, accept: 'application/json'}

        /** @type {RequestInit} */
        const init = {method, headers, redirect: 'manual'}
        if (body) {
            headers['content-type'] = 'application/json'
            init.body = JSON.stringify(body)
        }
        const response = await fetch(url, init)
        const text = await response.text()
        let data = null
        try {
            data = text ? JSON.parse(text) : null
        }
        catch {
            data = text
        }
        if (!response.ok) {
            const message = (data && typeof data === 'object' && (data.description || data.message)) ||
                (typeof data === 'string' && data) || response.statusText
            throw new MercuryApiError(response.status, message)
        }
        return data
    }
}

function asResult(value) {
    return {content: [{type: 'text', text: JSON.stringify(value, null, 2)}]}
}

/** @returns {any} */
function tool(handler) {
    return async(args) => {
        try {
            return asResult(await handler(args || {}))
        }
        catch (/** @type {any} */ err) {
            const prefix = err instanceof MercuryApiError ? `Mercury API error (${err.status})` : 'Error'
            return {isError: true, content: [{type: 'text', text: `${prefix}: ${err?.message || err}`}]}
        }
    }
}

export function buildMcpServer({user, callApi, version}) {
    const server = new McpServer({name: 'mercury-device-farm', version}, {
        // Every request gets a server of its own, so none can announce a change later on.
        capabilities: {tools: {listChanged: false}},
        instructions: 'Mercury is a real-device lab for Android, iOS and TVs. Use list_devices to discover devices. ' +
            'For automation: reserve_devices -> connect_device (returns remoteConnectUrl and Appium capabilities, ' +
            'usable with appium-mcp) -> run tests -> release_devices. Always release reserved groups when done.'
    })

    server.registerTool('whoami', {
        title: 'Current user',
        description: 'Return the Mercury user that owns the access token (email, name, privilege).',
        annotations: READ_ONLY
    }, tool(async() => {
        const {user: me} = await callApi('GET', '/user')
        return {email: me?.email, name: me?.name, privilege: me?.privilege}
    }))

    server.registerTool('list_devices', {
        title: 'List devices',
        description: 'List devices visible to the user with a compact summary. state is one of available, ' +
            'in_use, in_use_by_you, preparing, offline.',
        inputSchema: z.object({
            platform: z.string().optional()
                .describe('Filter by platform, e.g. android, ios, tvos, tizen, webos (LG TV), roku (case-insensitive)'),
            state: z.enum(['available', 'in_use', 'in_use_by_you', 'preparing', 'offline']).optional()
                .describe('Only return devices in this state'),
            version: z.string().optional().describe('OS version prefix, e.g. "14" or "17.4"'),
            query: z.string().optional().describe('Substring match on serial, name, manufacturer or model'),
            target: z.enum(['user', 'origin', 'bookable', 'standard', 'standardizable']).optional()
                .describe('Device universe; defaults to devices accessible by the user'),
            limit: z.number().int().min(1).max(500).optional().describe('Maximum devices to return (default 100)')
        }),
        annotations: READ_ONLY
    }, tool(async({platform, state, version, query, target, limit = 100}) => {
        const {devices = []} = await callApi('GET', '/devices', {query: {target}})
        const filtered = devices
            .filter(device => !platform || String(device.platform || '').toLowerCase() === platform.toLowerCase())
            .filter(device => !version || String(device.version || '').startsWith(version))
            .filter(device => !query || matchesQuery(device, query))
            .map(summarizeDevice)
            .filter(device => !state || device.state === state)
        return {total: filtered.length, devices: filtered.slice(0, limit)}
    }))

    server.registerTool('get_device', {
        title: 'Get device',
        description: 'Return full details of one device by serial.',
        inputSchema: z.object({serial: z.string().min(1).describe('Device serial')}),
        annotations: READ_ONLY
    }, tool(async({serial}) => {
        const {device} = await callApi('GET', `/devices/${encodeURIComponent(serial)}`)
        return {...device, state: deviceState(device)}
    }))

    server.registerTool('list_my_devices', {
        title: 'List my devices',
        description: 'List devices currently controlled by the user.',
        annotations: READ_ONLY
    }, tool(async() => {
        const {devices = []} = await callApi('GET', '/user/devices')
        return {total: devices.length, devices: devices.map(summarizeDevice)}
    }))

    server.registerTool('reserve_devices', {
        title: 'Reserve devices for automation',
        description: 'Reserve devices for an automation run. Creates a run on the Builds page and returns the ' +
            'group id and reserved devices. Provide either amount (with optional filters) or serials. ' +
            'Non-admin users can reserve at most 2 devices. Always call release_devices when finished.',
        inputSchema: z.object({
            run: z.string().min(1).describe('Run name shown on the Builds page'),
            timeout_sec: z.number().int().min(60).max(10800).default(1800)
                .describe('Reservation timeout in seconds (60-10800, default 1800)'),
            amount: z.number().int().min(1).optional().describe('Number of devices to reserve'),
            serials: z.array(z.string().min(1)).optional()
                .describe('Exact device serials to reserve; takes precedence over amount and filters'),
            need_amount: z.boolean().optional().describe('Fail unless the full amount can be reserved'),
            platform: z.enum(['android', 'ios', 'tvos']).optional().describe('Device type filter; tvos is Apple TV'),
            model: z.string().optional().describe('Device model filter'),
            version: z.string().optional().describe('OS version filter'),
            sdk: z.string().optional().describe('Android SDK level filter'),
            abi: z.string().optional().describe('Android ABI filter'),
            project: z.string().optional().describe('Project name, shown next to the owner of the run on the Builds page'),
            run_url: z.string().url().optional().describe('Link to the CI job shown on the Builds page')
        }),
        annotations: WRITE
    }, tool(async(args) => {
        if (!args.amount && !args.serials?.length) {
            throw new Error('Provide amount or serials')
        }
        const data = await callApi('GET', '/autotests', {query: {
            run: args.run,
            timeout: args.timeout_sec ?? 1800,
            amount: args.serials?.length ? null : args.amount,
            serials: args.serials?.join(','),
            need_amount: args.need_amount,
            type: args.platform,
            model: args.model,
            version: args.version,
            sdk: args.sdk,
            abi: args.abi,
            project: args.project,
            runUrl: args.run_url
        }})
        const group = data?.group || {}
        return {
            group_id: group.id,
            devices: (group.devices || []).map(summarizeDevice),
            next: 'Call connect_device for each serial, then release_devices with this group_id when done.'
        }
    }))

    server.registerTool('connect_device', {
        title: 'Connect device',
        description: 'Take control of a reserved device and open remote access. Returns remoteConnectUrl and an ' +
            'appium block with ready-to-use capabilities. With appium-mcp, run appium.setup commands on the ' +
            'Appium host. Check Android state and shell or iOS WDA status per appium.note, then pass appium.session ' +
            'directly to appium_session_management (capabilities is a JSON string). Android needs the host ADB key ' +
            'registered in Settings > Keys > ADB keys.',
        inputSchema: z.object({serial: z.string().min(1).describe('Device serial')}),
        annotations: WRITE
    }, tool(async({serial}) => {
        const connection = await callApi('POST', '/autotests/useDevice', {body: {serial}})
        if (connection?.platform) {
            return {...connection, appium: appiumConnection(connection.platform, connection.remoteConnectUrl, serial)}
        }
        let platform = null
        try {
            const {device} = await callApi('GET', `/devices/${encodeURIComponent(serial)}`)
            platform = device?.platform
        }
        catch {
            // The connection already succeeded; capabilities are only a convenience.
        }
        return {...connection, appium: appiumConnection(platform, connection?.remoteConnectUrl, serial)}
    }))

    server.registerTool('release_devices', {
        title: 'Release devices',
        description: 'Release an automation reservation (group) and optionally record the test outcome on the ' +
            'Builds page.',
        inputSchema: z.object({
            group_id: z.string().min(1).describe('Group id returned by reserve_devices'),
            result: z.enum(['passed', 'failed']).optional().describe('Test outcome badge for the Builds page')
        }),
        annotations: DESTRUCTIVE
    }, tool(args => callApi('DELETE', '/autotests', {query: {group: args.group_id, result: args.result}})))

    server.registerTool('list_builds', {
        title: 'List builds',
        description: 'List recent automation runs (builds) with state, owner, devices and test result.',
        inputSchema: z.object({
            limit: z.number().int().min(1).max(500).optional().describe('Maximum builds to return (default 20)')
        }),
        annotations: READ_ONLY
    }, tool(({limit = 20}) => callApi('GET', '/builds', {query: {limit}})))

    server.registerTool('get_build', {
        title: 'Get build',
        description: 'Return one automation run with its full scenario list.',
        inputSchema: z.object({id: z.string().min(1).describe('Build id (same as the reservation group id)')}),
        annotations: READ_ONLY
    }, tool(({id}) => callApi('GET', `/builds/${encodeURIComponent(id)}`)))

    server.registerTool('report_scenarios', {
        title: 'Report scenario results',
        description: 'Replace the scenario results of a run so they appear on the Builds page.',
        inputSchema: z.object({
            build_id: z.string().min(1).describe('Build id (same as the reservation group id)'),
            scenarios: z.array(z.object({
                name: z.string().min(1),
                status: z.enum(['passed', 'failed', 'skipped']),
                durationSec: z.number().optional(),
                error: z.string().optional(),
                serial: z.string().optional().describe('Serial of the reserved device that ran the scenario')
            })).max(500)
        }),
        annotations: WRITE
    }, tool(args =>
        callApi('PUT', `/builds/${encodeURIComponent(args.build_id)}/scenarios`, {body: {scenarios: args.scenarios}})))

    if (user?.privilege === ADMIN) {
        server.registerTool('get_usage', {
            title: 'Device usage report (admin)',
            description: 'Who used which device and for how long. Defaults to today 00:00 until now.',
            inputSchema: z.object({
                from: z.string().optional().describe('Range start (ISO date or epoch ms)'),
                to: z.string().optional().describe('Range end (ISO date or epoch ms)'),
                email: z.string().optional().describe('Filter by user email'),
                serial: z.string().optional().describe('Filter by device serial'),
                host: z.string().optional().describe('Filter by machine IP'),
                active: z.boolean().optional().describe('Include sessions that are still running (default true)')
            }),
            annotations: READ_ONLY
        }, tool(args => callApi('GET', '/usage', {query: args})))
    }

    return server
}

// The SDK would stream its answers to these clients; one JSON document is what they always got here.
async function serveOlderClient(server, request, options) {
    const transport = new WebStandardStreamableHTTPServerTransport({enableJsonResponse: true})
    await server.connect(transport)
    try {
        return await transport.handleRequest(request, options)
    }
    finally {
        await server.close()
    }
}

/**
 * Stateless Streamable HTTP MCP endpoint. Every tool call is forwarded to the
 * Mercury REST API with the caller's own Bearer token, so permissions, quotas
 * and validation stay identical to direct API usage.
 */
export function createMcpRouter({apiBaseUrl, authenticate, version = '0.0.0', log}) {
    const router = createRouter()
    const report = (/** @type {any} */ err) => log?.warn('MCP request failed: %s', err?.stack || err)

    const serverFor = (/** @type {any} */ {authInfo}) => buildMcpServer({
        user: authInfo.extra.user,
        callApi: createApiClient({apiBaseUrl, token: authInfo.token}),
        version
    })
    const newest = createMcpHandler(serverFor, {legacy: 'reject', onerror: report})

    // Protocol 2026-07-28 and the older ones, which start with a handshake, share one address.
    const serve = toNodeHandler({
        fetch: async(request, options) => await isLegacyRequest(request, options?.parsedBody) ?
            serveOlderClient(serverFor(options), request, options) :
            newest.fetch(request, options)
    }, {onerror: report})

    router.post('/', async(/** @type {any} */ req, res) => {
        const token = /^Bearer\s+(\S+)/.exec(req.headers.authorization || '')?.[1]
        if (!token) {
            res.setHeader('WWW-Authenticate', 'Bearer realm="mercury"')
            jsonRpcError(res, 401, 'Authorization header with "Bearer <access token>" is required')
            return
        }

        let user
        try {
            user = await authenticate(req)
        }
        catch (/** @type {any} */ err) {
            res.setHeader('WWW-Authenticate', 'Bearer realm="mercury", error="invalid_token"')
            jsonRpcError(res, err?.status || 401, err?.message || 'Unauthorized')
            return
        }

        req.auth = {token, clientId: user?.email || '', scopes: [], extra: {user}}
        await serve(req, res, req.body)
    })

    router.all('/', (req, res) => {
        res.setHeader('Allow', 'POST')
        jsonRpcError(res, 405, 'Method not allowed')
    })

    return router
}
