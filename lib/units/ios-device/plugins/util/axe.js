import {execFile} from 'node:child_process'
import {access, constants} from 'node:fs/promises'
import {promisify} from 'node:util'

// AXe (https://github.com/cameroncooke/AXe, installed separately with
// `brew install cameroncooke/axe/axe`) drives the iPhone Duo simulator where
// WebDriverAgent cannot: XCTest only sees the outer screen, so when the Duo is
// open Mercury streams and touches the active screen through AXe instead.

const run = promisify(execFile)
const CANDIDATES = ['/opt/homebrew/bin/axe', '/usr/local/bin/axe']

let resolved = null

/** The axe binary, or null when it is not installed. */
export function findAxe() {
    resolved ??= (async() => {
        const fromEnv = process.env.MERCURY_AXE_PATH
        for (const path of [fromEnv, ...CANDIDATES].filter(Boolean)) {
            if (await access(path, constants.X_OK).then(() => true, () => false)) {
                return path
            }
        }
        const which = await run('/usr/bin/which', ['axe']).catch(() => null)
        return which?.stdout.trim() || null
    })()
    return resolved
}

/** {width, height} in points, rotation (clockwise degrees that turn the screen's frames upright), role. */
export function parseDisplays(json) {
    const result = JSON.parse(json)?.data?.result
    const active = result?.activeScreen
    if (!active?.width || !active?.height) {
        throw new Error('AXe reported no active screen')
    }
    return {
        width: active.width,
        height: active.height,
        rotation: [90, 180, 270].includes(active.rotation) ? active.rotation : 0,
        role: active.role,
        posture: result.hinge?.posture || null
    }
}

// Mercury's rotation follows WDA: 90 is LANDSCAPE (device turned left), 270 is
// LANDSCAPERIGHT. AXe's rotation turns the other way: `rotate left` from portrait gives 270.
export const axeRotationToDegrees = rotation => (360 - rotation) % 360
export const degreesToAxeRotation = degrees => (360 - degrees) % 360

export class AxeClient {
    constructor(binary, udid) {
        this.binary = binary
        this.udid = udid
    }

    async run(args, timeout = 30000) {
        try {
            return (await run(this.binary, [...args, '--udid', this.udid], {timeout, maxBuffer: 8 * 1024 * 1024})).stdout
        }
        catch (error) {
            const detail = [error.stderr, error.stdout].filter(Boolean).join('\n').trim()
            throw new Error(`axe ${args[0]} failed: ${detail || error.message}`, {cause: error})
        }
    }

    async activeScreen() {
        return parseDisplays(await this.run(['--output', 'json', 'displays']))
    }

    tap(x, y) {
        return this.run(['tap', '-x', x.toFixed(1), '-y', y.toFixed(1)])
    }

    longPress(x, y, seconds = 1) {
        return this.run(['touch', '-x', x.toFixed(1), '-y', y.toFixed(1), '--down', '--up', '--delay', String(seconds)])
    }

    swipe(fromX, fromY, toX, toY, seconds) {
        return this.run([
            'swipe',
            '--start-x', fromX.toFixed(1), '--start-y', fromY.toFixed(1),
            '--end-x', toX.toFixed(1), '--end-y', toY.toFixed(1),
            '--duration', String(Math.max(0.1, Math.min(3, seconds)))
        ])
    }

    home() {
        return this.run(['button', 'home'])
    }

    /** closed, partial or open; waits for the screens to settle. */
    hinge(pose) {
        const angle = {closed: 'closed', partial: '128', open: 'open'}[pose]
        if (!angle) {
            throw new Error(`Unknown pose "${pose}" (closed, partial or open)`)
        }
        return this.run(['hinge', 'set', angle], 30000)
    }

    /**
     * Turns the active screen to an AXe rotation (0, 90, 180 or 270) a quarter turn at
     * a time and returns the screen it ended on. An app that does not support an
     * orientation makes AXe fail or skip it (`rotate right` from 90 can land on 270).
     */
    async rotateTo(rotation) {
        let screen = await this.activeScreen()
        for (let step = 0; step < 2 && screen.rotation !== rotation; step++) {
            const direction = (rotation - screen.rotation + 360) % 360 === 270 ? 'left' : 'right'
            await this.run(['rotate', direction, '--timeout', '5'], 15000)
            screen = await this.activeScreen()
        }
        return screen
    }

    streamArgs({fps, scale, quality}) {
        return ['stream-video', '--udid', this.udid, '--format', 'raw',
            '--fps', String(fps), '--scale', String(scale), '--quality', String(quality)]
    }
}

/**
 * Splits AXe's raw stream (a 4-byte big-endian length, then a JPEG) into frames.
 * Returns a push function for stdout chunks.
 */
export function rawFrameParser(onFrame, maxFrame = 32 * 1024 * 1024) {
    let buffer = Buffer.alloc(0)
    return chunk => {
        buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk
        while (buffer.length >= 4) {
            const length = buffer.readUInt32BE(0)
            if (length <= 0 || length > maxFrame) {
                throw new Error(`Invalid AXe frame length ${length}`)
            }
            if (buffer.length < 4 + length) {
                return
            }
            onFrame(buffer.subarray(4, 4 + length))
            buffer = buffer.subarray(4 + length)
        }
    }
}
