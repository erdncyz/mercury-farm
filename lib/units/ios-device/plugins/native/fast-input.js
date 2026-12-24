import {spawn, execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import {promisify} from 'node:util'
import logger from '../../../../util/logger.js'
import {connectHardwareButtons, HARDWARE_BUTTON_WARMUP_MS} from '../wda/hardware-buttons.js'
import {nativeTool} from './idb.js'
import {layoutOf, readKeyboard} from './keyboard-layout.js'

const log = logger.createLogger('ios-device:native')
const run = promisify(execFile)
const REPLY_TIMEOUT_MS = 8000
// The helper opens its connections one after the other and lets the phone register each
// (fastinput-helper.patch); with stale services left on the phone that takes seconds.
const READY_TIMEOUT_MS = 20000
const BUTTONS_TIMEOUT_MS = 6000
// The phone took keys without any pause; a busy app may need to see each one down.
const KEY_HOLD_MS = 8
// Off, or the dimmed lock screen of a phone whose display is always on.
const ASLEEP = ['off', 'inactiveOn']

export async function deviceInfo(serial, kind) {
    const {stdout} = await run('xcrun', ['devicectl', 'device', 'info', kind, '--device', serial, '--json-output', '-'],
        {timeout: 8000, maxBuffer: 4 * 1024 * 1024})
    return JSON.parse(stdout).result
}

export async function captureScreenshot(serial) {
    const dir = await mkdtemp('/tmp/mercury-shot-')
    try {
        const path = join(dir, 'screen.png')
        await run('xcrun', ['devicectl', 'device', 'capture', 'screenshot', '--device', serial,
            '--destination', path], {timeout: 10000})
        return await readFile(path)
    }
    finally {
        await rm(dir, {force: true, recursive: true})
    }
}

export function panelPoint({x, y}, rotation) {
    switch (rotation) {
    case 90: return {x: 1 - y, y: x}
    case 180: return {x: 1 - x, y: 1 - y}
    case 270: return {x: y, y: 1 - x}
    default: return {x, y}
    }
}

export class FastInput {
    constructor(serial) {
        this.serial = serial
        this.generation = 0
        // Counts helpers started, so a caller can tell a new one from the one it primed.
        this.opens = 0
    }

    async display() {
        const {displays} = await deviceInfo(this.serial, 'displays')
        const display = displays.find(screen => screen.primary)
        const [width, height] = display.nativeSize
        // The web canvas rotates a portrait framebuffer counterclockwise at 90 degrees.
        const rotation = {rot0: 0, rot90: 270, rot180: 180, rot270: 90}[display.currentOrientation]
        if (rotation === undefined) {
            throw new Error('Unknown physical display orientation')
        }
        return {width, height, scale: display.pointScale, rotation, asleep: ASLEEP.includes(display.backlightState)}
    }

    screenshot() {
        return captureScreenshot(this.serial)
    }

    holdTunnel(identifier) {
        const lease = spawn('xcrun', ['devicectl', 'device', 'notification', 'observe', '--device', identifier,
            '--name', randomUUID(), '--session-timeout', '300', '--timeout', '305', '--quiet'], {stdio: 'ignore'})
        const previous = this.lease
        this.lease = lease
        lease.on('error', () => lease.kill())
        lease.once('close', () => {
            if (this.lease === lease) {
                this.close()
            }
        })
        previous?.kill()
        this.renew = setTimeout(() => this.holdTunnel(identifier), 290000)
    }

    async open() {
        const generation = this.generation
        const [{hardwareProperties, identifier}] = await Promise.all([
            deviceInfo(this.serial, 'details'),
            this.connectButtons()
        ])
        if (generation !== this.generation) {
            throw new Error('Input lease released')
        }
        if (hardwareProperties?.udid !== this.serial || hardwareProperties.reality === 'simulated' ||
            !/^[a-f0-9-]{36}$/i.test(identifier)) {
            throw new Error('CoreDevice identity mismatch')
        }
        this.holdTunnel(identifier)
        const child = spawn(process.env.IOS_FAST_INPUT || nativeTool('fastinput-helper'), [identifier],
            {stdio: ['pipe', 'pipe', 'inherit']})
        this.child = child
        const lines = createInterface({input: child.stdout, crlfDelay: Infinity})
        const abort = error => {
            if (this.child === child) {
                this.close(error)
            }
        }
        child.on('error', abort)
        child.stdin.on('error', abort)
        child.once('close', code => abort(new Error('Fast Input exited: ' + code)))
        lines.on('line', line => {
            if (child === this.child) {
                this.waiter?.resolve(line)
            }
        })
        const response = await this.reply(READY_TIMEOUT_MS)
        if (!response.startsWith('ready ')) {
            throw new Error(response)
        }
        this.opens++
    }

    // While the phone sets up one more connection, gestures reach the screen late or not at
    // all (iOS 27.3), so the one for the buttons comes before the helper, not after it.
    async connectButtons() {
        this.buttons().catch(error => log.warn('The buttons of the phone did not open: %s', error.message))
        await Promise.race([this.buttonsConnected?.catch(() => {}), delay(BUTTONS_TIMEOUT_MS, null, {ref: false})])
    }

    reply(timeout = REPLY_TIMEOUT_MS) {
        if (this.waiter) {
            throw new Error('Concurrent Fast Input command')
        }
        const promise = new Promise((resolve, reject) => {
            this.waiter = {resolve, reject}
        })
        const waiter = this.waiter
        const timer = setTimeout(() => this.close(new Error('Fast Input timeout')), timeout)
        return promise.finally(() => {
            clearTimeout(timer)
            if (this.waiter === waiter) {
                this.waiter = null
            }
        })
    }

    async command(line) {
        if (/[\r\n\0]/.test(line)) {
            throw new Error('Invalid Fast Input line')
        }
        if (!this.child) {
            try {
                await this.open()
            }
            catch (error) {
                this.close()
                throw error
            }
        }
        if (!this.child?.stdin.writable) {
            throw new Error('Fast Input closed')
        }
        const response = this.reply()
        this.child.stdin.write(line + '\n')
        const result = await response
        if (result !== 'ok') {
            // Drop a broken XPC connection. Never replay a possibly delivered gesture.
            if (result.startsWith('err 6 ')) {
                this.close()
            }
            throw new Error(result)
        }
    }

    // Read again for every session: someone may have changed the keyboards on the phone.
    readLayout() {
        this.typesWith = this.keyboard().then(keyboard => {
            const layout = layoutOf(keyboard)
            if (!layout) {
                log.warn('Mercury has no key layout for the keyboard of this phone (%s)', keyboard || 'unknown')
            }
            return layout
        }).catch(error => {
            log.warn('Could not read the keyboard of the phone: %s', error?.message || error)
            return null
        })
        return this.typesWith
    }

    // An iPhone says it over the cable only; the same question through the tunnel is refused.
    async keyboard() {
        const {createLockdownServiceByUDID} = await import('appium-ios-remotexpc')
        const {lockdownService} = await createLockdownServiceByUDID(this.serial)
        return readKeyboard(lockdownService)
    }

    /** The name of the layout to pass to keystrokes(), or null when Mercury does not have it. */
    layout() {
        return this.typesWith || this.readLayout()
    }

    /**
     * @param {{usage: number, modifiers: number[]}[]} strokes
     * @param {() => boolean} [wanted] typing stops once this is false
     */
    async type(strokes, wanted = () => true) {
        // `keys` takes everything that is down. A modifier goes down before its key and up
        // after it: together in one report iOS 27.3 leaves the modifier out.
        const hold = usages => this.command(['keys', ...usages].join(' '))
        let held = []
        try {
            for (const {usage, modifiers} of strokes) {
                if (!wanted()) {
                    break
                }
                if (modifiers.join() !== held.join()) {
                    held = modifiers
                    await hold(held)
                }
                await hold([...held, usage])
                await delay(KEY_HOLD_MS)
                await hold(held)
            }
        }
        finally {
            if (held.length && this.child) {
                await hold([])
            }
        }
    }

    // The helper's legacy IndigoHIDButton class is absent on newer Xcode.
    // Navigation uses the same bottom-edge digitizer path as manual swipes.
    // `rotation` is how the screen is held (as in panelPoint). The helper only flags the
    // panel's own bottom edge as a system edge, so in landscape the swipe lands inside the
    // app; there the hardware Home press does the job (twice opens the app switcher).
    async button(name, rotation = 0) {
        if ((name === 'home' || name === 'appSwitcher') && rotation) {
            // The library's own 0.1 s between two presses: with 0.25 s iOS 27.3 took
            // every third pair for one Home after the other.
            await this.pressHardware('home', name === 'appSwitcher' ? 2 : 1)
            return
        }
        if (name === 'home' || name === 'appSwitcher') {
            await this.swipeUp(name === 'home')
            return
        }
        // A hardware home press also wakes the screen, which the edge swipe cannot.
        await this.pressHardware(name === 'unlock' ? 'home' : name)
    }

    // Home is a short flick, and the finger lifts while it moves: on the home screen iOS 27.3
    // takes a longer one for the app switcher. For the app switcher the finger slows down and
    // rests: inside an app iOS 27.3 takes one that stops at once for Home.
    async swipeUp(flick) {
        const steps = flick ? 8 : 24
        const point = {x: 0.5, y: 0.996}
        await this.touch('down', point)
        try {
            for (let i = 1; i <= steps; i++) {
                await delay(flick ? 8 : 12)
                point.y = 0.996 - (flick ? 0.3 * i / steps : 0.36 * Math.sin(Math.PI / 2 * i / steps))
                await this.touch('move', point)
            }
            if (!flick) {
                await delay(450)
            }
        }
        finally {
            await this.touch('up', point)
        }
    }

    async pressHardware(name, pressCount = 1) {
        const pending = this.buttons()
        try {
            await (await pending).pressButton(name, {pressCount})
        }
        catch (error) {
            this.dropButtons(pending)
            throw error
        }
    }

    // Each CoreDevice HID session registers new virtual services that backboardd
    // has to match before it routes their events. With stale services left on
    // the device that takes a while, so a session per press loses the press.
    // One warmed session is kept for the whole input lease instead.
    buttons() {
        if (!this.buttonService) {
            this.buttonsConnected = connectHardwareButtons(this.serial)
            const pending = this.buttonsConnected.then(service => delay(HARDWARE_BUTTON_WARMUP_MS, service))
            pending.catch(() => this.dropButtons(pending))
            this.buttonService = pending
        }
        return this.buttonService
    }

    dropButtons(pending = this.buttonService) {
        if (!pending) {
            return
        }
        if (this.buttonService === pending) {
            this.buttonService = null
        }
        pending.then(service => service.close()).catch(() => {})
    }

    async touch(phase, point) {
        if (phase === 'down') {
            this.edge = point.y >= 0.98
        }
        return this.command((this.edge ? 'edge ' : '') + phase + ' ' + point.x + ' ' + point.y)
    }

    close(reason = new Error('Fast Input closed')) {
        this.generation++
        clearTimeout(this.renew)
        const {lease, child} = this
        this.child = this.lease = null
        this.waiter?.reject(reason)
        child?.stdin.end('quit\n')
        if (child) {
            const timer = setTimeout(() => child.kill(), 1000)
            timer.unref()
            child.once('close', () => clearTimeout(timer))
        }
        lease?.kill()
        this.dropButtons()
    }
}
