import net from 'net'
import request from 'request-promise' // TODO: replace with fastest/standart lib
import Promise from 'bluebird'
import syrup from '@devicefarmer/stf-syrup'
import logger from '../../../../util/logger.js'
import * as iosutil from '../util/iosutil.js'
import wireutil from '../../../../wire/util.js'
import {BatteryEvent, DeviceStatusMessage, RotationEvent, SdkIosVersion} from '../../../../wire/wire.js'
import lifecycle from '../../../../util/lifecycle.js'
import db from '../../../../db/index.js'
import dbapi from '../../../../db/api.js'
import devicenotifier from '../devicenotifier.js'
import info from '../info/index.js'
import push from '../../../base-device/support/push.js'
import {AxeClient, axeRotationToDegrees, degreesToAxeRotation, findAxe} from '../util/axe.js'
import {simulatorEvents} from '../util/simulator.js'
import {createHardwareButtons, supportsHardwareButtons} from './hardware-buttons.js'
import {TvRemote, tvKeyAt} from './tv-remote.js'

/**
 * @param {any} raw
 * @param {number} fallback
 */
const parseMs = (raw, fallback) => {
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

/**
 * @param {any} raw
 * @param {number} fallback
 */
const parseNonNegative = (raw, fallback) => {
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

/**
 * @param {any} raw
 * @param {boolean} fallback
 */
const parseBool = (raw, fallback = false) => {
    if (typeof raw === 'boolean') {
        return raw
    }

    if (raw === undefined || raw === null || raw === '') {
        return fallback
    }

    const normalized = String(raw).trim().toLowerCase()
    if (['1', 'true', 'yes', 'on'].includes(normalized)) {
        return true
    }
    if (['0', 'false', 'no', 'off'].includes(normalized)) {
        return false
    }

    return fallback
}

const DEFAULT_WDA_ACTION_TIMEOUT_MS = parseMs(
    process.env.IOS_TOUCH_ACTION_TIMEOUT_MS || process.env.IOS_WDA_ACTION_TIMEOUT_MS,
    20000
)
const DEFAULT_WDA_REQUEST_TIMEOUT_MS = parseMs(process.env.IOS_WDA_REQUEST_TIMEOUT_MS, 12000)
const DEFAULT_WDA_SESSION_TIMEOUT_MS = parseMs(process.env.IOS_WDA_SESSION_TIMEOUT_MS, 20000)
const DEFAULT_IOS_TYPE_KEY_DELAY_MS = parseMs(process.env.IOS_TYPE_KEY_DELAY_MS, 120)
const DEFAULT_IOS_WDA_MJPEG_QUALITY = parseMs(process.env.IOS_WDA_MJPEG_QUALITY, 10)
const DEFAULT_IOS_WDA_MJPEG_SCALING = parseMs(process.env.IOS_WDA_MJPEG_SCALING, 50)
const DEFAULT_IOS_ACTION_TIMEOUT_RECOVERY_THRESHOLD = parseMs(process.env.IOS_ACTION_TIMEOUT_RECOVERY_THRESHOLD, 3)
const DEFAULT_IOS_TOUCH_RECOVERY_COOLDOWN_MS = parseMs(process.env.IOS_TOUCH_RECOVERY_COOLDOWN_MS, 12000)
const DEFAULT_IOS_WDA_LEAN_MODE = parseBool(process.env.IOS_WDA_LEAN_MODE, false)
const DEFAULT_IOS_WDA_TREE_CACHE_MS = parseNonNegative(process.env.IOS_WDA_TREE_CACHE_MS, 0)
const DEFAULT_IOS_WDA_WAIT_FOR_IDLE_TIMEOUT = parseNonNegative(process.env.IOS_WDA_WAIT_FOR_IDLE_TIMEOUT, 0.0)
const DEFAULT_IOS_WDA_ANIMATION_COOLOFF_TIMEOUT = parseNonNegative(process.env.IOS_WDA_ANIMATION_COOLOFF_TIMEOUT, 0.0)
const DEFAULT_IOS_WDA_MAX_CHILDREN = parseMs(process.env.IOS_WDA_MAX_CHILDREN, 0)
const WDA_EXIT_RECOVERY_MIN_UPTIME_MS = 60_000
const DEFAULT_IOS_WDA_ELEMENT_RESPONSE_ATTRIBUTES = process.env.IOS_WDA_ELEMENT_RESPONSE_ATTRIBUTES
    || 'type,label,name,enabled,visible,rect'
const buildDefaultRuntimeSettings = () => ({
    touchWatchdogTimeoutMs: DEFAULT_WDA_ACTION_TIMEOUT_MS,
    wdaRequestTimeoutMs: DEFAULT_WDA_REQUEST_TIMEOUT_MS,
    wdaSessionTimeoutMs: DEFAULT_WDA_SESSION_TIMEOUT_MS,
    actionTimeoutRecoveryThreshold: DEFAULT_IOS_ACTION_TIMEOUT_RECOVERY_THRESHOLD,
    touchRecoveryCooldownMs: DEFAULT_IOS_TOUCH_RECOVERY_COOLDOWN_MS,
    typeKeyDelayMs: DEFAULT_IOS_TYPE_KEY_DELAY_MS,
    wdaMjpegQuality: DEFAULT_IOS_WDA_MJPEG_QUALITY,
    wdaMjpegScaling: DEFAULT_IOS_WDA_MJPEG_SCALING,
    wdaLeanMode: DEFAULT_IOS_WDA_LEAN_MODE,
    wdaTreeCacheMs: DEFAULT_IOS_WDA_TREE_CACHE_MS,
    wdaWaitForIdleTimeout: DEFAULT_IOS_WDA_WAIT_FOR_IDLE_TIMEOUT,
    wdaAnimationCoolOffTimeout: DEFAULT_IOS_WDA_ANIMATION_COOLOFF_TIMEOUT,
    wdaMaxChildren: DEFAULT_IOS_WDA_MAX_CHILDREN
})

// WebDriverAgent types 60 characters a second, and the picture stands still for as long.
const MAX_KEYS_PER_REQUEST = 60

const HOME_SCREEN_APPS = ['com.apple.springboard', 'com.apple.Spotlight']

/**
 * How long a press lasts on the device: as long as the finger stayed. After half a second an icon opens its
 * menu, after two the icons can be moved. Zero stands for a tap.
 *
 * @param {number} heldMs
 */
const pressSeconds = heldMs => heldMs < 500 ? 0 : Math.min(heldMs, 3000) / 1000

// What a user sees as one character: an emoji can consist of several.
const visibleCharacters = new Intl.Segmenter()

const requestClient = request.defaults({
    forever: true,
    pool: {
        maxSockets: 64
    }
})

// iosutil.asciiparser has codes of its own for the arrow keys. iPhone and iPad
// need the W3C special keys instead, which WebDriverAgent 17.2+ dispatches as
// hardware keyboard arrows.
/** @type {Record<string, string>} */
const W3C_ARROW_KEYS = {
    '\v': '\uE012',
    '\0': '\uE013',
    '\f': '\uE014',
    '\x18': '\uE015'
}

/**
 * @param {string} value key value from iosutil.asciiparser
 * @returns {string}
 */
export function toWdaKeyValue(value) {
    return W3C_ARROW_KEYS[value] ?? value
}

export function createPasteboardPayload(text) {
    return {
        content: Buffer.from(text, 'utf-8').toString('base64'),
        contentType: 'plaintext'
    }
}

export function isPointerAction(body) {
    const sources = body?.actions
    return Array.isArray(sources) && sources.length > 0 && sources.every(source =>
        source?.type === 'pointer' && Array.isArray(source.actions) && source.actions.length > 0
    )
}

/**
 * Home-button iPhones (SE, 6/7/8 family) have a ~16:9 point size, while Face ID
 * iPhones are taller than 2:1 and iPads are below 1.6:1. On home-button iPhones a
 * swipe up from the bottom edge opens Control Center instead of the app switcher.
 *
 * @param {{width: number, height: number} | null | undefined} size
 * @returns {boolean}
 */
// Below 100% WDA decodes, redraws and re-encodes every MJPEG frame inside its own
// process. On a real device iOS kills it for that (cpu_resource_fatal: over 80% CPU
// for 60 s), seen on the iPad Air and the iPhone 16 Pro Max at 30 fps. At 100% the
// device's own JPEG passes straight through, and the Mac scales the frames for H.264.
// Simulators run WDA on the Mac with no such limit, so they keep the requested scale.
export function wdaMjpegScaling(requested, {isSimulator}) {
    return isSimulator ? requested : 100
}

export function hasPhysicalHomeButton(size) {
    const width = Number(size?.width)
    const height = Number(size?.height)
    if (!(width > 0 && height > 0)) {
        return false
    }
    const ratio = Math.max(width, height) / Math.min(width, height)
    return ratio >= 1.6 && ratio < 2
}

/**
 * Builds a `/wda/pressAndDragWithVelocity` body that drags up from the bottom
 * edge and holds mid-screen, which SpringBoard recognizes as the app switcher
 * gesture. Plain W3C pointer actions cannot express the hold reliably: iOS
 * treats them as a home flick or ignores them.
 *
 * @param {{width: number, height: number}} viewport Size in the current interface orientation
 */
export function buildAppSwitcherGesture({width, height}) {
    const x = Math.round(width / 2)
    return {
        fromX: x,
        fromY: Math.max(1, Math.round(height) - 2),
        toX: x,
        toY: Math.round(height / 2),
        pressDuration: 0.05,
        velocity: 1000,
        holdDuration: 0.8
    }
}

// A tap released while a swipe is still running on the device is replayed once
// the swipe finishes; past this age the user has moved on, so it is dropped.
export const QUEUED_TAP_MAX_AGE_MS = 3000
// Swipes made meanwhile wait their turn in the same way. A user makes one after the other
// while the device still replays a press: each is a gesture of its own and none replaces another.
const MAX_QUEUED_SWIPES = 3

// Bundled WDA recognizes absolute screen points by this source ID.
// Stock WDA treats it as an ordinary W3C pointer source.
const SCREEN_POINTER_ID = 'mercury-screen'

const TAP_MS = 50

/**
 * W3C tap body. A second zero-length pointerMove between down and up makes
 * XCTest take one more accessibility snapshot (~130 ms) without changing the tap.
 * A press is the same gesture with the finger down for longer.
 *
 * @param {number} x
 * @param {number} y
 * @param {number} [heldMs]
 */
export function buildTapActions(x, y, heldMs = 0) {
    return {
        actions: [
            {
                type: 'pointer',
                id: SCREEN_POINTER_ID,
                parameters: {pointerType: 'touch'},
                actions: [
                    {type: 'pointerMove', duration: 0, x, y},
                    {type: 'pointerDown', button: 0},
                    {type: 'pause', duration: Math.max(TAP_MS, Math.round(heldMs))},
                    {type: 'pointerUp'}
                ]
            }
        ]
    }
}

/**
 * Decides which queued gesture runs next so taps and swipes replay in the
 * order the user made them.
 *
 * @param {{queuedAt: number} | null} tap
 * @param {{queuedAt: number} | null} swipe
 * @param {number} now
 * @returns {'tap' | 'swipe' | 'stale-tap' | null}
 */
export function nextQueuedGesture(tap, swipe, now = Date.now()) {
    if (tap && now - tap.queuedAt > QUEUED_TAP_MAX_AGE_MS) {
        return 'stale-tap'
    }
    if (tap && (!swipe || tap.queuedAt <= swipe.queuedAt)) {
        return 'tap'
    }
    return swipe ? 'swipe' : null
}

/**
 * Creates a WDA session and performs one fast WDA restart when XCTest accepts
 * connections but cannot finish session bootstrap. The restart callback uses
 * the already-built runner, so it does not alter or require persisted signing
 * settings.
 *
 * @param {{
 *   createSession: () => Promise<any>;
 *   restartWda?: () => Promise<any>;
 *   maxAttempts?: number;
 * }} options
 * @returns {Promise<{response: any; sessionId: string}>}
 */
export async function createWdaSessionWithRecovery({
    createSession,
    restartWda,
    maxAttempts = 2
}) {
    const attempts = Math.max(1, Math.floor(maxAttempts))
    let lastError = null

    for (let attempt = 1; attempt <= attempts; attempt += 1) {
        try {
            const response = await createSession()
            const sessionId = response?.sessionId || response?.value?.sessionId
            if (!sessionId) {
                throw new Error('Missing WDA sessionId')
            }
            return {response, sessionId}
        }
        catch (error) {
            lastError = error
            if (attempt >= attempts || typeof restartWda !== 'function') {
                throw error
            }
            await restartWda()
        }
    }

    throw lastError || new Error('Unable to create WDA session')
}

/**
 * Uses the WDA MJPEG socket as a WDA liveness signal. Brief drops are retried
 * because usbmux tunnels blip (e.g. on USB re-enumeration); `onLost` fires only
 * when the connection cannot be re-established.
 * While suspended (WDA is being restarted on purpose) a dropped connection is
 * not counted against the budget. Releasing the suspension, or maxSuspendMs
 * passing first so a hung restart cannot keep the worker alive without WDA,
 * reconnects with a fresh budget.
 * @param {{
 *   socket: net.Socket;
 *   port: number;
 *   host: string;
 *   log: any;
 *   onLost: () => void;
 *   attempts?: number;
 *   retryDelayMs?: number;
 *   stableMs?: number;
 *   maxSuspendMs?: number;
 * }} options
 */
export function watchWdaMjpeg({socket, port, host, log, onLost, attempts = 4, retryDelayMs = 2000, stableMs = 30000, maxSuspendMs = 120000}) {
    let retry = attempts
    let stableTimer = null
    let stopped = false
    let suspended = 0
    let suspendGeneration = 0
    let suspendTimer = null
    let reconnectPending = false

    const connect = () => {
        log.info('connecting to WdaMjpeg')
        socket.connect(port, host, () => {
            log.info(`Connected to WdaMjpeg ${host}:${port}`)
            clearTimeout(stableTimer)
            stableTimer = setTimeout(() => {
                retry = attempts
            }, stableMs)
            stableTimer.unref?.()
        })
    }

    const endSuspension = () => {
        clearTimeout(suspendTimer)
        suspendTimer = null
        suspended = 0
        suspendGeneration += 1
        if (stopped) {
            return
        }
        retry = attempts
        if (reconnectPending) {
            reconnectPending = false
            connect()
        }
    }

    // 'close' always follows 'error'; without a listener a refused reconnect would crash the worker.
    socket.on('error', (err) => log.warn(`WdaMjpeg socket error: ${err?.message || err}`))
    socket.on('close', async(hadError) => {
        clearTimeout(stableTimer)
        if (stopped) {
            return
        }
        log.info(`WdaMjpeg connection was closed${hadError ? ' by error' : ''}`)
        if (suspended) {
            log.info('WdaMjpeg connection lost while WDA restarts; reconnecting after the restart')
            reconnectPending = true
            return
        }
        if (!retry) {
            stopped = true
            onLost()
            return
        }
        // One blip is normal (usbmux re-enumeration, provider restart); only repeated losses are worth a warning.
        const logAt = retry === attempts ? log.info : log.warn
        logAt.call(log, `WdaMjpeg connection lost; reconnecting (${retry} attempts left)`)
        await new Promise(r => setTimeout(r, retryDelayMs))
        --retry
        if (stopped) {
            return
        }
        if (suspended) {
            reconnectPending = true
            return
        }
        connect()
    })
    connect()

    return {
        stop() {
            stopped = true
            clearTimeout(stableTimer)
            clearTimeout(suspendTimer)
            socket.destroy()
        },
        /** @returns {() => void} releases this suspension */
        suspend() {
            suspended += 1
            const generation = suspendGeneration
            if (!suspendTimer) {
                suspendTimer = setTimeout(() => {
                    log.warn(`WDA restart is taking longer than ${maxSuspendMs}ms; watching WdaMjpeg again`)
                    endSuspension()
                }, maxSuspendMs)
                suspendTimer.unref?.()
            }
            let released = false
            return () => {
                if (released || generation !== suspendGeneration) {
                    return
                }
                released = true
                suspended -= 1
                if (!suspended) {
                    endSuspension()
                }
            }
        }
    }
}

export default syrup.serial()
    .dependency(devicenotifier)
    .dependency(push)
    .dependency(info)
    .define(async(options, notifier, push, info) => {
        const log = logger.createLogger('wdaClient')
        // XCTest only sees the outer screen of a foldable simulator, so taps,
        // swipes and the home button go through AXe while the inner one is active.
        const useAxe = Boolean(options.isSimulator && options.foldable)
        let axeInputPromise = null
        const axeInput = () => {
            axeInputPromise ??= findAxe()
                .then(async binary => {
                    if (!binary) {
                        log.warn('AXe is not installed; the open iPhone Duo cannot be controlled')
                        return null
                    }
                    const client = new AxeClient(binary, options.serial)
                    const screen = await client.activeScreen()
                    return screen.role === 'inner' ? {client, screen} : null
                })
                .catch(error => {
                    axeInputPromise = null
                    log.warn('AXe input is unavailable: %s', error.message)
                    return null
                })
            return axeInputPromise
        }
        log.info('WdaClient.js initializing...')
        await db.connect()
        const socket = new net.Socket() // wtf why is this not part of the WdaClient object?

        class WdaClient {
            baseUrl = iosutil.getUri(options.wdaHost, options.wdaPort)
            sessionId = null

            /** @type {any} */
            orientation = null
            touchDownParams = {}
            tapStartAt = 0

            /** @type {any}*/
            deviceSize = null

            osVersion = null
            hardwareButtons = createHardwareButtons(options.serial)

            /**
             * @type {{ type: string; value: any; }[]}
             */
            typeKeyActions = []

            /** @type {NodeJS.Timeout | undefined} */
            typeKeyTimerId = undefined
            typing = Promise.resolve()

            /** @type {PromiseLike<any>} */
            frontTurn = Promise.resolve()
            typeKeyDelay = DEFAULT_IOS_TYPE_KEY_DELAY_MS
            runtimeSettings = buildDefaultRuntimeSettings()
            viewportScaling = null
            upperCase = false
            isSwiping = false
            swipeStartedAt = 0
            pendingSwipes = []
            /** @type {{params: any, seconds: number, queuedAt: number} | null} */
            pendingTap = null
            touchSwiped = false
            isOpeningAppSwitcher = false
            isRotating = false
            /** @type {Promise<void> | null} */
            rotationBarrier = null
            lastRotationAt = 0
            lastRotationTarget = null

            /**
             * Last active screen of a foldable simulator read with AXe
             * @type {ReturnType<typeof import('../util/axe.js').parseDisplays> | null}
             */
            foldableScreen = null
            consecutiveActionTimeouts = 0
            isRecoveringFromActionTimeout = false
            lastActionRecoveryAt = 0
            sessionStartPromise = null
            sessionRecoveryPromise = null
            screenRecoveryPromise = null
            activeActionRequests = 0
            deviceType = options.tv ? 'Apple TV' : null
            tvRemote = new TvRemote({
                log,
                typeDelayMs: () => this.typeKeyDelay,
                send: async(path, body) => {
                    // The session ends with its last viewer; without a new one the next press would be lost.
                    // While WebDriverAgent restarts, presses are dropped instead of arriving all at once.
                    if (!this.sessionId && !this.screenRecoveryPromise) {
                        try {
                            await this.startSession()
                        }
                        catch {
                            // startSession logs the reason; the request below then fails quietly.
                        }
                    }
                    return this.handleRequest({
                        method: 'POST',
                        uri: `${this.baseUrl}/session/${this.sessionId}${path}`,
                        body,
                        json: true,
                        // The answer comes once a long text is typed, about 60 characters a second.
                        timeout: this.runtimeSettings.wdaRequestTimeoutMs + 50 * (body.value?.length || 0)
                    })
                }
            })
            treeElementsCache = {
                fetchedAt: 0,
                value: null
            }
            getDeviceType() {
                if (this.deviceType !== null) {
                    return this.deviceType
                }
                return dbapi.getDeviceType(options.serial).then((deviceType) => {
                    if (!deviceType) {
                        return null
                    }
                    log.info('Reusing device type value: %s', deviceType)
                    this.deviceType = deviceType
                    return this.deviceType
                }).catch((err) => {
                    log.error('Error getting device type from DB')
                    return lifecycle.fatal(err)
                })
            }
            startSession() {
                if (this.sessionStartPromise) {
                    return this.sessionStartPromise
                }

                this.sessionStartPromise = (async() => {
                    log.info('verifying wda session status...')
                    this.getDeviceType()
                    let reusedExistingSession = false
                    const params = {
                        capabilities: {},
                    }

                    return this.handleRequest({
                        method: 'GET',
                        uri: `${this.baseUrl}/status`,
                        json: true,
                    })
                        .then((statusResponse) => {
                            log.info(`status response: ${JSON.stringify(statusResponse)}`)
                            // Reuse existing session if WDA already has one.
                            if (statusResponse?.sessionId) {
                                reusedExistingSession = true
                                this.sessionId = statusResponse.sessionId
                                log.info(`reusing existing wda session: ${this.sessionId}`)
                                this.applyMjpegSettings().catch((err) => {
                                    log.warn('Failed to apply WDA MJPEG settings on reused session: %s', err?.message || err)
                                })
                                this.setStatus(3)
                                if (this.deviceType !== 'Apple TV') {
                                    this.getOrientation()
                                    this.batteryIosEvent()
                                }
                                this.setVersion(null, statusResponse)
                                return this.size()
                            }
                            return null
                        })
                        .then((sizeOrNull) => {
                            // A missing cached device size does not mean the WDA
                            // session is missing. Creating a second session here
                            // invalidates the reused one while requests are in flight.
                            if (reusedExistingSession) {
                                return sizeOrNull
                            }
                            log.info('starting wda session...')
                            return createWdaSessionWithRecovery({
                                createSession: () => this.handleRequest({
                                    method: 'POST',
                                    uri: `${this.baseUrl}/session`,
                                    body: params,
                                    json: true,
                                }),
                                restartWda: typeof options.restartWda === 'function'
                                    ? async() => {
                                        log.warn('WDA session bootstrap failed; restarting the existing WDA runner')
                                        this.sessionId = null
                                        await options.restartWda()
                                    }
                                    : undefined
                            })
                                .then(({response: sessionResponse, sessionId}) => {
                                    log.info(`startSession response: ${JSON.stringify(sessionResponse)}`)
                                    this.setVersion(sessionResponse)
                                    this.sessionId = sessionId
                                    log.info(`sessionId: ${this.sessionId}`)
                                    this.applyMjpegSettings().catch((err) => {
                                        log.warn('Failed to apply WDA MJPEG settings on new session: %s', err?.message || err)
                                    })
                                    if (this.deviceType !== 'Apple TV') {
                                        this.getOrientation()
                                        this.batteryIosEvent()
                                    }
                                    this.setStatus(3)
                                    return this.size()
                                })
                                .catch((err) => {
                                    log.error('"startSession" No valid response from web driver: %s', err)
                                    return Promise.reject(err)
                                })
                        })
                })()
                    .finally(() => {
                        this.sessionStartPromise = null
                    })

                return this.sessionStartPromise
            }
            stopSession(opts = {}) {
                log.info('stopping wda session: %s', this.sessionId)
                let currentSessionId = this.sessionId
                this.sessionId = null
                if (currentSessionId === null) {
                    return Promise.resolve()
                }
                return this.handleRequest({
                    method: 'DELETE',
                    uri: `${this.baseUrl}/session/${currentSessionId}`,
                    timeout: opts.timeout
                })
            }
            setStatus(status) {
                push.send([
                    wireutil.global,
                    wireutil.pack(DeviceStatusMessage, {serial: options.serial, status})
                ])
            }
            buildWdaSessionSettings() {
                const baseScaling = Math.max(1, Math.min(100, this.runtimeSettings.wdaMjpegScaling))
                const effectiveScaling = wdaMjpegScaling(
                    this.viewportScaling ? Math.min(baseScaling, this.viewportScaling) : baseScaling,
                    {isSimulator: options.isSimulator}
                )

                /** @type {any} */
                const settings = {
                    mjpegServerFramerate: Math.max(1, Number(options.screenFrameRate || 30)),
                    mjpegServerScreenshotQuality: Math.max(1, Math.min(100, this.runtimeSettings.wdaMjpegQuality)),
                    mjpegScalingFactor: effectiveScaling,
                    // Turning a landscape frame costs WDA the same redraw as scaling, and
                    // iOS kills it after about a minute. A device sends the frame as
                    // captured, with its EXIF orientation; the Mac or the browser turns it.
                    mjpegFixOrientation: Boolean(options.isSimulator)
                }

                if (this.runtimeSettings.wdaLeanMode) {
                    settings.shouldUseCompactResponses = true
                    settings.elementResponseAttributes = DEFAULT_IOS_WDA_ELEMENT_RESPONSE_ATTRIBUTES
                }

                settings.waitForIdleTimeout = this.runtimeSettings.wdaWaitForIdleTimeout
                settings.animationCoolOffTimeout = this.runtimeSettings.wdaAnimationCoolOffTimeout

                if (this.runtimeSettings.wdaMaxChildren > 0) {
                    settings.snapshotMaxDepth = this.runtimeSettings.wdaMaxChildren
                }

                return settings
            }
            updateRuntimeSettings(runtimeSettings = {}) {
                this.runtimeSettings = {
                    ...this.runtimeSettings,
                    touchWatchdogTimeoutMs: parseMs(runtimeSettings.touchWatchdogTimeoutMs, this.runtimeSettings.touchWatchdogTimeoutMs),
                    wdaRequestTimeoutMs: parseMs(runtimeSettings.wdaRequestTimeoutMs, this.runtimeSettings.wdaRequestTimeoutMs),
                    wdaSessionTimeoutMs: parseMs(runtimeSettings.wdaSessionTimeoutMs, this.runtimeSettings.wdaSessionTimeoutMs),
                    actionTimeoutRecoveryThreshold: parseMs(runtimeSettings.actionTimeoutRecoveryThreshold, this.runtimeSettings.actionTimeoutRecoveryThreshold),
                    touchRecoveryCooldownMs: parseMs(runtimeSettings.touchRecoveryCooldownMs, this.runtimeSettings.touchRecoveryCooldownMs),
                    typeKeyDelayMs: parseMs(runtimeSettings.typeKeyDelayMs, this.runtimeSettings.typeKeyDelayMs),
                    wdaMjpegQuality: parseMs(runtimeSettings.wdaMjpegQuality, this.runtimeSettings.wdaMjpegQuality),
                    wdaMjpegScaling: parseMs(runtimeSettings.wdaMjpegScaling, this.runtimeSettings.wdaMjpegScaling),
                    wdaLeanMode: parseBool(runtimeSettings.wdaLeanMode, this.runtimeSettings.wdaLeanMode),
                    wdaTreeCacheMs: parseNonNegative(runtimeSettings.wdaTreeCacheMs, this.runtimeSettings.wdaTreeCacheMs),
                    wdaWaitForIdleTimeout: parseNonNegative(runtimeSettings.wdaWaitForIdleTimeout, this.runtimeSettings.wdaWaitForIdleTimeout),
                    wdaAnimationCoolOffTimeout: parseNonNegative(runtimeSettings.wdaAnimationCoolOffTimeout, this.runtimeSettings.wdaAnimationCoolOffTimeout),
                    wdaMaxChildren: parseMs(runtimeSettings.wdaMaxChildren, this.runtimeSettings.wdaMaxChildren)
                }

                this.typeKeyDelay = this.runtimeSettings.typeKeyDelayMs

                log.info('Applied iOS runtime settings: %s', JSON.stringify(this.runtimeSettings))

                this.applyMjpegSettings().catch((err) => {
                    log.warn('Failed to apply runtime WDA MJPEG settings: %s', err?.message || err)
                })
            }
            resetRuntimeSettings() {
                this.runtimeSettings = buildDefaultRuntimeSettings()
                this.typeKeyDelay = this.runtimeSettings.typeKeyDelayMs
                this.viewportScaling = null
                log.info('Restored default iOS runtime settings')
                this.applyMjpegSettings().catch((err) => {
                    log.warn('Failed to apply default WDA MJPEG settings: %s', err?.message || err)
                })
            }
            setViewportScaling(scaling) {
                const next = scaling === null ? null : Math.max(20, Math.min(100, Math.round(scaling)))
                if (this.viewportScaling === next) {
                    return
                }
                this.viewportScaling = next
                log.info('Viewport scaling set to %s', next === null ? 'default' : next + '%')
                this.applyMjpegSettings().catch((err) => {
                    log.warn('Failed to apply viewport WDA MJPEG settings: %s', err?.message || err)
                })
            }
            applyMjpegSettings() {
                if (!this.sessionId) {
                    return Promise.resolve()
                }

                const settings = this.buildWdaSessionSettings()

                log.info('Applying WDA MJPEG settings: %s', JSON.stringify(settings))
                return this.handleRequest({
                    method: 'POST',
                    uri: `${this.baseUrl}/session/${this.sessionId}/appium/settings`,
                    body: {settings},
                    json: true
                })
            }
            typeKey(params) {
                if (params.value?.[0]) {
                    this.typeKeys([params.value[0]])
                }
            }

            /** Types a text as it is, also one that reads like the name of a key. */
            typeText(text) {
                // WebDriverAgent types only the first visible character of a value.
                this.typeKeys(Array.from(visibleCharacters.segment(text),
                    ({segment}) => /^\r?\n$/.test(segment) ? '\r' : segment))
            }

            /**
             * Collects what is typed, so a word is one request. It leaves with the space that
             * ends it, or once nothing was typed for a moment.
             *
             * @param {string[]} keys
             */
            typeKeys(keys) {
                if (!keys.length) {
                    return
                }
                for (const key of keys) {
                    const value = toWdaKeyValue(this.upperCase ? key.toUpperCase() : key)
                    this.typeKeyActions.push({type: 'keyDown', value}, {type: 'keyUp', value})
                }
                clearTimeout(this.typeKeyTimerId)
                if (keys.at(-1) === ' ') {
                    this.sendTypedKeys()
                }
                else {
                    this.typeKeyTimerId = setTimeout(() => this.sendTypedKeys(), this.typeKeyDelay)
                }
            }
            sendTypedKeys() {
                const session = this.sessionId
                while (this.typeKeyActions.length) {
                    const actions = this.typeKeyActions.splice(0, 2 * MAX_KEYS_PER_REQUEST)
                    // One request at a time: two on their way at once may arrive in the wrong order.
                    this.typing = this.typing.then(() => {
                        // The session ends with its user, whose text must not reach the next one.
                        if (session !== this.sessionId) {
                            return
                        }
                        return this.handleRequest({
                            method: 'POST',
                            uri: `${this.baseUrl}/session/${session}/actions`,
                            body: {actions: [{type: 'key', id: 'keyboard', actions}]},
                            json: true
                        })
                    }).catch(error => log.warn('Could not type: %s', error?.message || error))
                }
            }
            tap(params) {
                this.tapStartAt = (new Date()).getTime()
                this.touchDownParams = params
                this.touchSwiped = false
            }
            homeBtn() {
                if (useAxe) {
                    return axeInput().then(input => input ? input.client.home() : this.wdaHomeBtn())
                }
                return this.wdaHomeBtn()
            }
            usesHardwareHome() {
                return this.deviceType !== 'Apple TV' &&
                    supportsHardwareButtons({isSimulator: options.isSimulator, osVersion: this.osVersion})
            }
            wdaHomeBtn() {
                if (!this.usesHardwareHome()) {
                    return this.springBoardHome()
                }
                // Activating SpringBoard does nothing while the app switcher, App Library or Today View
                // (all SpringBoard) is showing, and a press does nothing while iOS asks something. So both.
                return this.hardwareButtons.press('home').then(() => this.activateSpringBoard(), error => {
                    log.warn('Hardware Home press failed, using WDA: %s', error?.message || error)
                    return this.springBoardHome()
                })
            }
            activateSpringBoard() {
                return this.handleRequest({method: 'POST', uri: `${this.baseUrl}/wda/homescreen`, json: true})
            }
            async springBoardHome() {
                // The app switcher, App Library and the search stay open when SpringBoard is
                // activated; they need a press. The one in the app switcher leads back to where
                // it was opened, be it an app or the search.
                for (const app of HOME_SCREEN_APPS) {
                    if (await this.activeApp() === app) {
                        await this.pressButtonSendRequest('home')
                    }
                }
                // `pressButton home` reports success but is a no-op on real devices
                // running iOS 17/26 with the current XCTest; activating SpringBoard
                // is reliable on every iOS version.
                await this.activateSpringBoard()
                // #801 Reset coordinates to Portrait mode after pressing home button
                if (this.orientation && this.orientation !== 'PORTRAIT') {
                    // The Home Screen is open and upright, even if iOS refuses.
                    await this.rotation({orientation: 'PORTRAIT'}).catch(() => {})
                }
            }

            /**
             * The bundle id of the app in front. iOS also names services that draw a part of the screen
             * for others, such as a web page in an app or the folder in the Dock of an iPad. They are no
             * apps: nobody can open them.
             */
            async activeApp() {
                const read = path => this.handleRequest({
                    method: 'GET',
                    uri: `${this.baseUrl}/session/${this.sessionId}/wda/${path}`,
                    json: true
                }).then(response => response?.value)
                const isService = bundleId => bundleId?.endsWith('ViewService')

                const front = (await read('activeAppInfo'))?.bundleId
                if (!isService(front)) {
                    return front
                }
                const shown = [].concat(await read('apps/list') || [])
                return shown.map(({bundleId}) => bundleId).find(bundleId => !isService(bundleId))
            }
            swipe(params) {
                if (this.deviceType !== 'Apple TV') {
                    // The touch-up that ends this gesture must not also fire a tap.
                    this.touchSwiped = true
                }
                return this.afterRotation(() => this.performSwipe(params))
            }
            afterRotation(send) {
                const barrier = this.rotationBarrier
                if (!barrier) {
                    return send()
                }
                const session = this.sessionId
                return barrier.then(() => {
                    if (session && session === this.sessionId && !this.rotationBarrier) {
                        return send()
                    }
                })
            }
            performSwipe(params) {
                const deviceSize = this.deviceSize || this.size()
                if (!deviceSize) {
                    log.warn('Ignoring swipe: device size is not known yet')
                    return Promise.resolve()
                }
                const scale = iosutil.swipe(this.orientation, params, deviceSize)
                const durationSeconds = Number(scale.duration)
                const swipeDurationMs = Math.max(
                    100,
                    Math.min(
                        1500,
                        Number.isFinite(durationSeconds) && durationSeconds > 0 ?
                            durationSeconds * 1000 :
                            300
                    )
                )
                const body = {
                    actions: [
                        {
                            type: 'pointer',
                            id: SCREEN_POINTER_ID,
                            parameters: {pointerType: 'touch'},
                            actions: [
                                {type: 'pointerMove', duration: 0, x: scale.fromX, y: scale.fromY},
                                {type: 'pointerDown', button: 0},
                                {type: 'pause', duration: 0},

                                {type: 'pointerMove',
                                    duration: swipeDurationMs,
                                    x: Math.round(scale.toX),
                                    y: Math.round(scale.toY)},
                                {type: 'pointerUp'}
                            ],
                        }
                    ],
                }
                // Keep the user's coordinates and duration. Native directional
                // swipes target the whole application and can miss a scrollable
                // pane, particularly in iPad split-view interfaces.
                const requestParams = {
                    method: 'POST',
                    uri: `${this.baseUrl}/session/${this.sessionId}/actions`,
                    body,
                    json: true
                }
                if (this.deviceType === 'Apple TV') {
                    return log.error('Swipe is not supported')
                }
                let swipeOperation = () => {
                    if (this.isSwiping) {
                        this.pendingSwipes.push({params, queuedAt: Date.now()})
                        if (this.pendingSwipes.length > MAX_QUEUED_SWIPES) {
                            this.pendingSwipes.shift()
                        }
                        return
                    }

                    if (!this.isSwiping) {
                        this.isSwiping = true
                        this.swipeStartedAt = Date.now()
                        const swipeResetTimeoutMs = this.runtimeSettings.touchWatchdogTimeoutMs + 1000
                        const swipeResetTimer = setTimeout(() => {
                            this.isSwiping = false
                            log.warn('Swipe watchdog reset triggered after %sms', swipeResetTimeoutMs)
                        }, swipeResetTimeoutMs)

                        const sentAt = Date.now()
                        return this.sendSwipe(requestParams, params).then(() => {
                            log.info('Swipe returned in %sms (requested movement %sms)', Date.now() - sentAt, Math.round(swipeDurationMs))
                        }).catch((err) => {
                            log.warn('Swipe request failed: %s', err?.message || err)
                        }).finally(() => {
                            clearTimeout(swipeResetTimer)
                            this.isSwiping = false
                            this.swipeStartedAt = 0
                            this.flushPendingGestures()
                        })
                    }
                }
                return swipeOperation()
            }
            sendSwipe(requestParams, params) {
                if (!useAxe) {
                    return this.handleRequest(requestParams)
                }
                return axeInput().then(input => {
                    if (!input) {
                        return this.handleRequest(requestParams)
                    }
                    const {width, height} = input.screen
                    const seconds = Number(params.duration)
                    return input.client.swipe(
                        params.fromX * width, params.fromY * height,
                        params.toX * width, params.toY * height,
                        Number.isFinite(seconds) && seconds > 0 ? seconds : 0.3
                    )
                })
            }
            flushPendingGestures() {
                while (Date.now() - this.pendingSwipes[0]?.queuedAt > QUEUED_TAP_MAX_AGE_MS) {
                    const {queuedAt} = this.pendingSwipes.shift()
                    log.warn('Dropping swipe queued %sms ago behind a slow gesture', Date.now() - queuedAt)
                }
                const tap = this.pendingTap
                const swipe = this.pendingSwipes[0] || null
                const next = nextQueuedGesture(tap, swipe)

                if (next === 'stale-tap' && tap) {
                    log.warn('Dropping tap queued %sms ago behind a slow swipe', Date.now() - tap.queuedAt)
                    this.pendingTap = null
                    return this.flushPendingGestures()
                }
                if (next === 'tap' && tap) {
                    this.pendingTap = null
                    return this.performTapInOrder(tap)
                }
                if (next === 'swipe') {
                    this.pendingSwipes.shift()
                    return this.performSwipe(swipe.params)
                }
            }
            touchUp() {
                if (this.touchSwiped || !this.size()) {
                    return
                }
                const tap = {
                    params: this.touchDownParams,
                    seconds: this.tapStartAt ? pressSeconds(Date.now() - this.tapStartAt) : 0,
                    queuedAt: Date.now()
                }
                if (this.isSwiping) {
                    // An earlier swipe is still running on the device; replay this
                    // tap after it instead of dropping it.
                    this.pendingTap = tap
                    return
                }
                // A press takes as long as the finger stayed; what the user does meanwhile waits for it here.
                return this.afterRotation(() => tap.seconds ? this.performTapInOrder(tap) : this.performTap(tap))
            }
            // Holds the gesture lock so input arriving meanwhile keeps its order.
            performTapInOrder(tap) {
                this.isSwiping = true
                this.swipeStartedAt = Date.now()
                return Promise.resolve()
                    .then(() => this.performTap(tap))
                    .catch(err => log.warn('Queued tap failed: %s', err?.message || err))
                    .finally(() => {
                        this.isSwiping = false
                        this.swipeStartedAt = 0
                        this.flushPendingGestures()
                    })
            }
            performTap(tap) {
                if (!useAxe) {
                    return this.performWdaTap(tap)
                }
                return axeInput().then(input => {
                    if (!input) {
                        return this.performWdaTap(tap)
                    }
                    const x = tap.params.x * input.screen.width
                    const y = tap.params.y * input.screen.height
                    return tap.seconds ? input.client.longPress(x, y, tap.seconds) : input.client.tap(x, y)
                })
            }
            performWdaTap({params, seconds}) {
                if (this.deviceSize) {
                    let {x, y} = params
                    const isLandscape = iosutil.isLandscapeOrientation(this.orientation)
                    x *= isLandscape ? this.deviceSize.height : this.deviceSize.width
                    y *= isLandscape ? this.deviceSize.width : this.deviceSize.height
                    if (this.deviceType === 'Apple TV') {
                        return this.tvRemote.press(tvKeyAt(x, y), seconds > 1 ? 1 : 0)
                    }
                    if (!seconds) {
                        log.info(options.deviceName)
                    }
                    // A press goes the way of a tap. As /wda/touchAndHold it stopped the screen
                    // for as long as it lasted, so its menu showed only after the finger was up.
                    return this.handleRequest({
                        method: 'POST',
                        uri: `${this.baseUrl}/session/${this.sessionId}/actions`,
                        body: buildTapActions(x, y, seconds * 1000),
                        json: true,
                    })
                }
            }
            tapDeviceTreeElement(message) {
                const params = {
                    using: 'link text',
                    value: 'label=' + message.label,
                }
                return new Promise((resolve, reject) => {
                    this.handleRequest({
                        method: 'POST',
                        uri: `${this.baseUrl}/session/${this.sessionId}/elements`,
                        body: params,
                        json: true
                    })
                        .then(response => {
                            const element = response?.value?.[0]
                            const ELEMENT = element && element.ELEMENT
                            if (!ELEMENT) {
                                throw new Error('Unable to find iOS tree element by label')
                            }
                            return this.handleRequest({
                                method: 'POST',
                                uri: `${this.baseUrl}/session/${this.sessionId}/element/${ELEMENT}/click`,
                                body: {},
                                json: true
                            })
                        })
                        .catch(err => {
                            log.error(err)
                        })
                })
            }
            doubleClick() {
                if (!this.isSwiping && this.deviceSize) {
                    const {x, y} = this.touchDownParams
                    const isLandscape = iosutil.isLandscapeOrientation(this.orientation)
                    const params = {
                        x: x * (isLandscape ? this.deviceSize.height : this.deviceSize.width),
                        y: y * (isLandscape ? this.deviceSize.width : this.deviceSize.height)
                    }
                    return this.handleRequest({
                        method: 'POST',
                        uri: `${this.baseUrl}/session/${this.sessionId}/wda/doubleTap`,
                        body: params,
                        json: true
                    })
                }
            }
            size() {
                if (this.deviceSize !== null) {
                    return this.deviceSize
                }
                log.info('getting device window size...')
                const {width, height, scale} = info.extendedInfo

                if (!width || !height || !scale) {
                    // Without it no touch finds its place, so it is measured again for the next one.
                    info.reportSize()
                    return null
                }

                if (this.deviceType !== 'Apple TV') {
                    // Touch mapping uses a portrait baseline and applies the
                    // current orientation for each gesture. WDA's initial window
                    // metrics may themselves have been captured in landscape.
                    this.deviceSize = {
                        height: Math.max(width, height) / scale,
                        width: Math.min(width, height) / scale
                    }
                }
                else if (this.orientation === 'PORTRAIT' || !this.orientation) {
                    this.deviceSize = {height: height / scale, width: width / scale}
                }
                else if (this.orientation === 'LANDSCAPE') {
                    this.deviceSize = {height: width / scale, width: height / scale}
                }
                else {
                    this.deviceSize = {height: height, width: width}
                }
                return this.deviceSize
            }
            setVersion(currentSession, statusResponse = null) {
                const sdkVersion = iosutil.deviceOsVersion(statusResponse, currentSession)
                if (!sdkVersion) {
                    log.warn('WDA sdkVersion is missing in session/status response')
                    return
                }
                log.info('Setting current device version: ' + sdkVersion)
                this.osVersion = sdkVersion
                if (this.usesHardwareHome()) {
                    // Opened now so the first Home press is not lost while it warms up.
                    this.hardwareButtons.warm()
                }
                push.send([
                    wireutil.global,
                    wireutil.pack(SdkIosVersion, {id: options.serial, sdkVersion})
                ])
            }
            openUrl(message) {
                const params = {
                    url: message.url
                }
                return this.handleRequest({
                    method: 'POST',
                    uri: `${this.baseUrl}/session/` + this.sessionId + '/url',
                    body: params,
                    json: true
                })
            }
            screenshot() {
                return new Promise((resolve, reject) => {
                    this.handleRequest({
                        method: 'GET',
                        uri: `${this.baseUrl}/screenshot`,
                        json: true
                    })
                        .then(response => {
                            try {
                                resolve(response)
                            }
                            catch (e) {
                                reject(e)
                            }
                        })
                        .catch(err => reject(err))
                })
            }
            rotationRetryAt = 0
            rotationRetryDelay = 0

            getOrientation() {
                const session = this.sessionId
                if (!session || Date.now() < this.rotationRetryAt) {
                    return Promise.resolve()
                }
                return this.handleRequest({
                    method: 'GET',
                    uri: `${this.baseUrl}/session/${this.sessionId}/rotation`,
                    json: true
                }).then((response) => {
                    if (session !== this.sessionId) {
                        return
                    }

                    // /orientation collapses both landscape directions. WDA's z
                    // axis is opposite to the angle used to rotate native frames.
                    const z = response?.value?.z
                    if (!Number.isFinite(z)) {
                        if (!this.rotationRetryDelay) {
                            log.warn('WDA returned no usable rotation, backing off until it responds')
                        }
                        this.rotationRetryDelay = Math.min(4000, this.rotationRetryDelay * 2 || 800)
                        this.rotationRetryAt = Date.now() + this.rotationRetryDelay
                        return
                    }
                    this.rotationRetryAt = 0
                    this.rotationRetryDelay = 0
                    // A transient unknown angle still means WDA is responding.
                    const nextOrientation = iosutil.degreesToOrientation((360 - z) % 360)
                    if (nextOrientation && this.orientation !== nextOrientation) {
                        this.orientation = nextOrientation
                        log.info('Current device orientation: ' + this.orientation)
                    }
                })
            }
            rotation(params) {
                const targetOrientation = params?.orientation
                if (!targetOrientation) {
                    return Promise.resolve()
                }

                const now = Date.now()
                const isDuplicateRotation =
                    this.lastRotationTarget === targetOrientation &&
                    (now - this.lastRotationAt) < 3000

                if (this.isRotating || isDuplicateRotation) {
                    return Promise.resolve()
                }

                // XCTest acknowledges rotation while UIKit is still animating.
                // A pointer during that transition can stall the queue for 5s.
                // Share a single deadline so consecutive taps keep their order.
                const barrier = Promise.delay(600)
                this.rotationBarrier = barrier
                barrier.then(() => {
                    if (this.rotationBarrier === barrier) {
                        this.rotationBarrier = null
                    }
                })
                const previousOrientation = this.orientation
                this.lastRotationAt = now
                this.lastRotationTarget = targetOrientation
                this.orientation = targetOrientation
                this.rotationRetryAt = 0
                this.isRotating = true
                return this.handleRequest({
                    method: 'POST',
                    uri: `${this.baseUrl}/session/${this.sessionId}/orientation`,
                    body: params,
                    json: true
                }).then(val => {
                    if (!val) {
                        this.orientation = previousOrientation
                        this.lastRotationTarget = null
                        throw new Error('The screen did not turn')
                    }
                    this.getOrientation()
                    this.size()
                    // @ts-ignore
                    const rotationDegrees = iosutil.orientationToDegrees(this.orientation)
                    push.send([
                        wireutil.global,
                        wireutil.pack(RotationEvent, {serial: options.serial, rotation: rotationDegrees})
                    ])
                    this.isRotating = false
                }).catch((err) => {
                    this.isRotating = false
                    return Promise.reject(err)
                })
            }

            /**
             * Rotates the open iPhone Duo with AXe: WDA cannot turn its inner screen. Resolves
             * false when the outer screen is active, which WDA rotates.
             */
            async rotateInnerScreen(degrees) {
                const input = useAxe ? await axeInput() : null
                if (!input) {
                    return false
                }
                this.isRotating = true
                let screen = null
                try {
                    screen = await input.client.rotateTo(degreesToAxeRotation(degrees))
                }
                finally {
                    this.isRotating = false
                    // The capture, the input and the UI follow the screen, also after a failed turn
                    if (!screen || screen.rotation !== input.screen.rotation) {
                        simulatorEvents.emit('screen', options.serial)
                    }
                }
                return true
            }

            /**
             * Rotation of a foldable simulator's active screen in degrees, read with AXe: WDA keeps
             * reporting the orientation it last set itself. Restarts the AXe capture and input when
             * the inner screen turned on its own (an app rotated it). Null for other devices.
             */
            async foldableRotation() {
                const binary = useAxe ? await findAxe() : null
                if (!binary) {
                    return null
                }
                const screen = await new AxeClient(binary, options.serial).activeScreen()
                const degrees = axeRotationToDegrees(screen.rotation)
                if (screen.role !== 'inner') {
                    // WDA taps on the outer screen are mapped with this orientation
                    this.orientation = iosutil.degreesToOrientation(degrees) || this.orientation
                }
                const known = this.foldableScreen
                this.foldableScreen = screen
                const changed = known && (known.role !== screen.role || known.rotation !== screen.rotation)
                if (changed && (known.role === 'inner' || screen.role === 'inner')) {
                    simulatorEvents.emit('screen', options.serial)
                }
                return degrees
            }
            batteryIosEvent() {
                return this.handleRequest({
                    method: 'GET',
                    uri: `${this.baseUrl}/session/${this.sessionId}/wda/batteryInfo`,
                    json: true,
                })
                    .then((batteryInfoResponse) => {
                        if (!batteryInfoResponse?.value) {
                            log.warn('WDA battery response is empty')
                            return
                        }
                        let batteryState = iosutil.batteryState(batteryInfoResponse.value.state)
                        let batteryLevel = iosutil.batteryLevel(batteryInfoResponse.value.level)
                        push.send([
                            wireutil.global,
                            wireutil.pack(BatteryEvent, {serial: options.serial, status: batteryState, health: 'good', source: 'usb', level: batteryLevel, scale: 1, temp: 0, voltage: 5})
                        ])
                    })
                    .then(() => {
                        log.info('Setting new device battery info')
                    })
                    .catch((err) => log.info(err))
            }
            getTreeElements() {
                if (this.runtimeSettings.wdaTreeCacheMs > 0) {
                    const cacheAge = Date.now() - this.treeElementsCache.fetchedAt
                    if (this.treeElementsCache.value && cacheAge <= this.runtimeSettings.wdaTreeCacheMs) {
                        return Promise.resolve(this.treeElementsCache.value)
                    }
                }

                return this.handleRequest({
                    method: 'GET',
                    // customActions is unused by Mercury and slows JSON source generation on deep trees.
                    uri: `${this.baseUrl}/source?format=json&excluded_attributes=customActions`,
                    json: true
                }).then((response) => {
                    this.treeElementsCache = {
                        fetchedAt: Date.now(),
                        value: response
                    }
                    return response
                })
            }
            pressButtonSendRequest(params) {
                return this.handleRequest({
                    method: 'POST',
                    uri: `${this.baseUrl}/session/${this.sessionId}/wda/pressButton`,
                    body: {
                        name: params
                    },
                    json: true
                })
            }
            switchCharset() {
                this.upperCase = !this.upperCase
                log.info(this.upperCase)
            }
            appActivate(params) {
                return this.handleRequest({
                    method: 'POST',
                    uri: `${this.baseUrl}/session/${this.sessionId}/wda/apps/activate`,
                    body: {
                        bundleId: params
                    },
                    json: true
                })
            }
            openAppSwitcher() {
                if (this.isOpeningAppSwitcher) {
                    return Promise.resolve()
                }

                const deviceSize = this.deviceSize || this.size()
                if (!deviceSize) {
                    log.warn('Cannot open the app switcher before the device size is known')
                    return Promise.resolve()
                }

                this.isOpeningAppSwitcher = true
                let request
                if (hasPhysicalHomeButton(deviceSize)) {
                    // The bottom-edge swipe opens Control Center on these devices.
                    request = this.pressButtonSendRequest('home')
                        .then(() => this.pressButtonSendRequest('home'))
                }
                else {
                    const isLandscape = this.orientation === 'LANDSCAPE' ||
                        this.orientation === 'UIA_DEVICE_ORIENTATION_LANDSCAPERIGHT'
                    request = this.handleRequest({
                        method: 'POST',
                        uri: `${this.baseUrl}/session/${this.sessionId}/wda/pressAndDragWithVelocity`,
                        body: buildAppSwitcherGesture({
                            width: isLandscape ? deviceSize.height : deviceSize.width,
                            height: isLandscape ? deviceSize.width : deviceSize.height
                        }),
                        json: true
                    })
                }
                return request.finally(() => {
                    this.isOpeningAppSwitcher = false
                })
            }
            pressPower() {
                return this.handleRequest({
                    method: 'GET',
                    uri: `${this.baseUrl}/session/${this.sessionId}/wda/locked`,
                    json: true
                }).then(response => this.setLocked(response?.value !== true))
            }
            setLocked(locked) {
                return this.handleRequest({
                    method: 'POST',
                    uri: `${this.baseUrl}/session/${this.sessionId}/wda/${locked ? 'lock' : 'unlock'}`,
                    json: true
                })
            }

            // Lights a sleeping screen and leaves a lock screen that needs no passcode; a phone that is awake
            // stays as it is. Needs no session, which only starts with the first viewer.
            wake() {
                return this.handleRequest({method: 'POST', uri: `${this.baseUrl}/wda/unlock`, json: true})
            }

            /** @returns {PromiseLike<boolean | null>} null when WebDriverAgent does not answer */
            isLocked() {
                return this.handleRequest({method: 'GET', uri: `${this.baseUrl}/wda/locked`, json: true})
                    .then(response => response ? response.value === true : null)
            }

            /**
             * Runs `action` while WebDriverAgent is the app in front, then brings back the one that was.
             * iOS keeps the clipboard from apps in the background: WebDriverAgent would read nothing
             * there and lose what it writes, both without an error.
             *
             * @template T
             * @param {() => PromiseLike<T>} action
             * @returns {PromiseLike<T>}
             */
            inFront(action) {
                const runner = options.wdaRunnerBundleId
                // One at a time, or the second would take WebDriverAgent for the app to bring back.
                const turn = this.frontTurn.then(async() => {
                    const app = await this.activeApp()
                    if (!await this.appActivate(runner)) {
                        throw new Error('WebDriverAgent could not come to the front')
                    }
                    try {
                        return await action()
                    }
                    finally {
                        await (!app || [runner, ...HOME_SCREEN_APPS].includes(app) ? this.homeBtn() : this.appActivate(app))
                    }
                })
                this.frontTurn = turn.then(() => {}, () => {})
                return turn
            }
            getClipBoard() {
                return this.inFront(() => this.handleRequest({
                    method: 'POST',
                    uri: `${this.baseUrl}/session/${this.sessionId}/wda/getPasteboard`,
                    json: true
                })).then(response => {
                    if (!response) {
                        throw new Error('Unable to read clipboard')
                    }
                    return Buffer.from(response.value || '', 'base64').toString('utf-8')
                })
            }
            setClipBoard(text) {
                return this.inFront(() => this.handleRequest({
                    method: 'POST',
                    uri: `${this.baseUrl}/session/${this.sessionId}/wda/setPasteboard`,
                    body: createPasteboardPayload(text),
                    json: true
                })).then(response => {
                    if (!response) {
                        throw new Error('Unable to set clipboard')
                    }
                    return response
                })
            }
            async handleRequest(requestOpt) {
                const requestUri = String(requestOpt?.uri || '')
                const requestMethod = String(requestOpt?.method || 'GET').toUpperCase()
                const isNullSessionUri = /\/session\/null(\/|$)/.test(requestUri)

                const isSessionBootstrapCall = requestMethod === 'POST' && /\/session$/.test(requestUri)
                const isDirectionalSwipeCall = /\/wda\/swipe$/.test(requestUri)
                const isActionCall = /\/actions$/.test(requestUri)
                    || isDirectionalSwipeCall
                    || /\/wda\/(doubleTap|touchAndHold|pressAndDragWithVelocity)$/.test(requestUri)
                    || /\/element\/.+\/click$/.test(requestUri)
                const shouldPauseScreenCapture = isActionCall &&
                    !isPointerAction(requestOpt?.body) &&
                    !isDirectionalSwipeCall

                const timeout = requestOpt?.timeout || (
                    isSessionBootstrapCall
                        ? this.runtimeSettings.wdaSessionTimeoutMs
                        : isActionCall
                            ? this.runtimeSettings.touchWatchdogTimeoutMs
                            : this.runtimeSettings.wdaRequestTimeoutMs
                )

                const requestOptions = {
                    ...requestOpt,
                    timeout
                }

                if (shouldPauseScreenCapture) {
                    this.activeActionRequests += 1
                    try {
                        await options.pauseScreenCapture?.()
                    }
                    catch (error) {
                        log.warn('Could not pause iOS screen capture for WDA action: %s', error?.message || error)
                    }
                }

                return new Promise((resolve, reject) => {
                    requestClient(requestOptions)
                        .then(response => {
                            if (isActionCall) {
                                this.consecutiveActionTimeouts = 0
                            }
                            // Not the data: it holds what the user types and pastes.
                            log.verbose('Request has been sent to WDA: %s %s', requestMethod, requestUri)
                            return resolve(response)
                        })
                        .catch(async(err) => {
                            const errMes = err?.error?.value?.message
                            const isTimeout = err?.name === 'RequestError' && /ETIMEDOUT|ESOCKETTIMEDOUT/i.test(err?.message || '')

                            if (isNullSessionUri) {
                                if (!this.sessionStartPromise) {
                                    this.startSession().catch((sessionStartErr) => {
                                        log.warn('Failed to recover from null session URI: %s', sessionStartErr?.message || sessionStartErr)
                                    })
                                }
                                resolve()
                                return
                            }

                            // Session bootstrap must fail loudly so startSession can
                            // restart the wedged XCTest runner and retry once. The old
                            // behavior resolved undefined and surfaced as a misleading
                            // WebSocket authentication error.
                            if (isSessionBootstrapCall) {
                                log.warn('WDA session bootstrap request failed: %s', err?.message || err)
                                reject(err)
                                return
                            }

                            if (!errMes || [
                                'Timed out while waiting until the screen gets locked',
                                'unlocked',
                                'Unable To Rotate Device'
                            ].includes(errMes)) {
                                if (isTimeout) {
                                    log.warn('WDA request timeout (%sms): %s %s', timeout, requestMethod, requestUri)
                                    if (isActionCall) {
                                        this.consecutiveActionTimeouts += 1
                                        if (this.consecutiveActionTimeouts >= this.runtimeSettings.actionTimeoutRecoveryThreshold && !this.isRecoveringFromActionTimeout) {
                                            const now = Date.now()
                                            const elapsedSinceLastRecovery = now - this.lastActionRecoveryAt
                                            if (elapsedSinceLastRecovery < this.runtimeSettings.touchRecoveryCooldownMs) {
                                                log.warn('WDA action timeout recovery is cooling down (%sms remaining)', this.runtimeSettings.touchRecoveryCooldownMs - elapsedSinceLastRecovery)
                                                resolve()
                                                return
                                            }

                                            this.isRecoveringFromActionTimeout = true
                                            this.lastActionRecoveryAt = now
                                            log.warn('WDA action timeout threshold reached, restarting WDA session')
                                            this.renewSession()
                                        }
                                    }
                                }
                                resolve()
                                return
                            }

                            if (errMes.includes('Session does not exist')) {
                                // An Appium session can replace Mercury's cached session.
                                // Never recreate a deleted session or replay a gesture on a new owner.
                                const staleId = requestUri.match(/\/session\/([^/?]+)/)?.[1]
                                if (!staleId || requestMethod === 'DELETE' || !this.sessionId) {
                                    resolve()
                                    return
                                }
                                try {
                                    if (this.sessionId === staleId) {
                                        await this.startSession()
                                    }
                                    if (requestMethod === 'GET' && this.sessionId && this.sessionId !== staleId) {
                                        const uri = requestUri.replace(`/session/${staleId}`, `/session/${this.sessionId}`)
                                        resolve(await requestClient({...requestOptions, uri}))
                                        return
                                    }
                                }
                                catch (recoveryError) {
                                    log.warn('WDA session recovery failed: %s', String(recoveryError))
                                }
                                resolve()
                                return
                            }

                            if (errMes.includes('StatusCodeError')) {
                                log.error(`WDA request failed: ${err}`)
                            }
                            else if (errMes.includes('was deleted while this request was still pending')) {
                                // Expected race: the session was closed (e.g. the user left)
                                // while a poll was in flight. The next request recovers.
                                log.debug(`WDA request outlived its session: ${errMes}`)
                            }
                            else {
                                log.warn(`Unexpected WDA request error: ${err?.message || err}`)
                            }

                            resolve() // TODO: or reject?

                            // TODO: refactoring needed
                            // #409: capture wda/appium crash asap and exit with status 1 from Mercury
                            // notifier.setDeviceTemporaryUnavialable(err)
                            // notifier.setDeviceAbsent(err)
                            // lifecycle.fatal(err) // exit with error code 1 is the best way to activate valid auto-healing steps with container(s) restart
                        })
                }).finally(async() => {
                    if (shouldPauseScreenCapture) {
                        this.activeActionRequests = Math.max(0, this.activeActionRequests - 1)
                        if (this.activeActionRequests === 0) {
                            try {
                                await options.resumeScreenCapture?.()
                            }
                            catch (error) {
                                log.warn('Could not resume iOS screen capture after WDA action: %s', error?.message || error)
                            }
                        }
                    }
                })
            }
            // "Repair touch" on the page: also forgets a gesture that never ended.
            async repair() {
                this.isSwiping = false
                this.swipeStartedAt = 0
                this.pendingSwipes = []
                this.pendingTap = null
                this.rotationBarrier = null
                this.isRotating = false
                this.isOpeningAppSwitcher = false
                await this.renewSession()
                if (!this.sessionId) {
                    throw new Error('WebDriverAgent did not start a new session')
                }
            }

            // A session can stop taking gestures although it still answers; a new one takes them again.
            renewSession() {
                if (!this.sessionRecoveryPromise) {
                    this.sessionRecoveryPromise = this.stopSession({timeout: 1000})
                        .catch((sessionStopErr) => {
                            log.warn('Failed stopping WDA session during recovery: %s', sessionStopErr?.message || sessionStopErr)
                        })
                        .then(() => this.startSession())
                        .catch((sessionStartErr) => {
                            log.warn('Failed starting WDA session during recovery: %s', sessionStartErr?.message || sessionStartErr)
                        })
                        .finally(() => {
                            this.consecutiveActionTimeouts = 0
                            this.isRecoveringFromActionTimeout = false
                            this.sessionRecoveryPromise = null
                        })
                }
                return this.sessionRecoveryPromise
            }
            isGestureActive() {
                return this.isSwiping || this.isRotating || this.activeActionRequests > 0
            }
            recoverScreenCapture(reason = 'screen frame stall') {
                if (this.screenRecoveryPromise) {
                    return this.screenRecoveryPromise
                }
                if (typeof options.restartWda !== 'function') {
                    return Promise.reject(new Error('WDA restart is unavailable'))
                }

                this.screenRecoveryPromise = (async() => {
                    log.warn('Restarting WDA after %s', reason)
                    this.sessionId = null
                    this.sessionStartPromise = null
                    this.sessionRecoveryPromise = null
                    this.isSwiping = false
                    this.swipeStartedAt = 0
                    this.pendingSwipes = []
                    this.pendingTap = null
                    this.activeActionRequests = 0
                    await options.restartWda()
                    await this.startSession()
                    log.info('WDA screen capture recovery completed')
                })().finally(() => {
                    this.screenRecoveryPromise = null
                })
                return this.screenRecoveryPromise
            }
            pressButton(key) {
                if (this.deviceType === 'Apple TV') {
                    return this.tvRemote.press(key)
                }
                switch (key) {
                case 'settings':
                    return this.appActivate('com.apple.Preferences')
                case 'store':
                    return this.appActivate('com.apple.AppStore')
                case 'volume_up':
                    return this.pressButtonSendRequest('volumeUp')
                case 'volume_down':
                    return this.pressButtonSendRequest('volumeDown')
                case 'power':
                    return this.pressPower()
                case 'camera':
                    // Few models have a camera button that WDA could press.
                    return this.appActivate('com.apple.camera')
                case 'search':
                    return this.appActivate('com.apple.mobilesafari')
                case 'finder':
                    return this.appActivate('com.apple.findmy')
                case 'home':
                    return this.homeBtn()
                case 'app_switch':
                    return this.openAppSwitcher()
                case 'mute': {
                    let i
                    for (i = 0; i < 16; i++) {
                        Promise.delay(1000).then(() => {
                            this.pressButtonSendRequest('volumeDown')
                        })
                    }
                    return true
                }
                case 'switch_charset': {
                    return this.switchCharset()
                }
                // Media button requests in case there's future WDA compatibility
                case 'media_play_pause':
                    return log.error('Non-existent button in WDA')
                case 'media_stop':
                    return log.error('Non-existent button in WDA')
                case 'media_next':
                    return log.error('Non-existent button in WDA')
                case 'media_previous':
                    return log.error('Non-existent button in WDA')
                case 'media_fast_forward':
                    return log.error('Non-existent button in WDA')
                case 'media_rewind':
                    return log.error('Non-existent button in WDA')
                default:
                    return this.pressButtonSendRequest(key)
                }
            }
        }

        // #410: Use status 6 (preparing) on WDA startup. Only sent once so an
        // MJPEG reconnect does not flip an active session back to preparing.
        push.send([
            wireutil.global,
            wireutil.pack(DeviceStatusMessage, {serial: options.serial, status: 6})
        ])
        const mjpegWatcher = watchWdaMjpeg({
            socket,
            port: options.mjpegPort,
            host: options.wdaHost,
            log,
            // Launching over Wi-Fi takes longer (WDAService allows it 210 s).
            maxSuspendMs: options.tv ? 240000 : 120000,
            onLost: () => {
                // The notifier already publishes absence and runs graceful shutdown.
                if (!lifecycle.ending) {
                    notifier.setDeviceAbsent('WdaMjpeg connection is lost')
                }
            }
        })
        lifecycle.observe(() => mjpegWatcher.stop())
        // A deliberate WDA restart closes the MJPEG stream for longer than the
        // reconnect budget; without this the worker exits right before WDA is back.
        const restartWda = options.restartWda
        if (typeof restartWda === 'function') {
            options.restartWda = async(...args) => {
                const release = mjpegWatcher.suspend()
                try {
                    const result = await restartWda(...args)
                    options.reopenScreenCapture?.()
                    return result
                }
                finally {
                    release()
                }
            }
        }
        const wdaClient = new WdaClient()
        lifecycle.observe(() => wdaClient.hardwareButtons.close())
        if (useAxe) {
            simulatorEvents.on('screen', udid => {
                if (udid !== options.serial) {
                    return
                }
                axeInputPromise = null
                wdaClient.foldableScreen = null
                wdaClient.foldableRotation()
                    .then(degrees => {
                        if (degrees !== null) {
                            push.send([
                                wireutil.global,
                                wireutil.pack(RotationEvent, {serial: options.serial, rotation: degrees})
                            ])
                        }
                    })
                    .catch(error => log.warn('Could not read the simulator rotation: %s', error.message))
            })
        }
        // XCTest ends the WDA run on its own now and then (seen after ~24-26h).
        // Bring it back in place instead of letting the MJPEG watcher end the
        // worker and drop the user's session. A WDA that dies right after start
        // is left to the watcher, so a broken runner cannot restart in a loop.
        options.onUnexpectedWdaExit = ({uptimeMs}) => {
            if (uptimeMs < WDA_EXIT_RECOVERY_MIN_UPTIME_MS) {
                log.warn('WDA exited %sms after start; not restarting it in place', uptimeMs)
                return
            }
            Promise.resolve(wdaClient.recoverScreenCapture('unexpected WDA exit')).catch((err) => {
                log.warn('Could not restart WDA after it exited: %s', err?.message || err)
            })
        }
        return wdaClient
    })
