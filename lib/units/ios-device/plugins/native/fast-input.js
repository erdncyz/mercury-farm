import {spawn, execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {setTimeout as delay} from 'node:timers/promises'
import {promisify} from 'node:util'
import {nativeTool} from './idb.js'

const run = promisify(execFile)
const BUTTON_WARMUP_MS = 2000
// Two Home presses this close together open the app switcher.
const DOUBLE_PRESS_MS = 150
export async function deviceInfo(serial, kind) {
    const {stdout} = await run('xcrun', ['devicectl', 'device', 'info', kind, '--device', serial, '--json-output', '-'],
        {timeout: 8000, maxBuffer: 4 * 1024 * 1024})
    return JSON.parse(stdout).result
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
        return {width, height, scale: display.pointScale, rotation}
    }

    async screenshot() {
        const dir = await mkdtemp('/tmp/mercury-shot-')
        try {
            const path = join(dir, 'screen.png')
            await run('xcrun', ['devicectl', 'device', 'capture', 'screenshot', '--device', this.serial,
                '--destination', path], {timeout: 10000})
            return await readFile(path)
        }
        finally {
            await rm(dir, {force: true, recursive: true})
        }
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
        const {hardwareProperties, identifier} = await deviceInfo(this.serial, 'details')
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
        const response = await this.reply()
        if (!response.startsWith('ready ')) {
            throw new Error(response)
        }
        this.opens++
        this.buttons().catch(() => {})
    }

    reply() {
        if (this.waiter) {
            throw new Error('Concurrent Fast Input command')
        }
        const promise = new Promise((resolve, reject) => {
            this.waiter = {resolve, reject}
        })
        const waiter = this.waiter
        const timer = setTimeout(() => this.close(new Error('Fast Input timeout')), 8000)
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

    // The helper's legacy IndigoHIDButton class is absent on newer Xcode.
    // Navigation uses the same bottom-edge digitizer path as manual swipes.
    // `rotation` is how the screen is held (as in panelPoint). The helper only flags the
    // panel's own bottom edge as a system edge, so in landscape the swipe lands inside the
    // app; there the hardware Home press does the job (twice opens the app switcher).
    async button(name, rotation = 0) {
        if ((name === 'home' || name === 'appSwitcher') && rotation) {
            await this.pressHardware('home')
            if (name === 'appSwitcher') {
                await delay(DOUBLE_PRESS_MS)
                await this.pressHardware('home')
            }
            return
        }
        if (name === 'home' || name === 'appSwitcher') {
            const point = {x: 0.5, y: 0.996}
            await this.touch('down', point)
            try {
                for (let i = 1; i <= 15; i++) {
                    point.y = 0.996 - i * 0.028
                    await this.touch('move', point)
                    await delay(10)
                }
                if (name === 'appSwitcher') {
                    await delay(450)
                }
            }
            finally {
                await this.touch('up', point)
            }
            return
        }
        // A hardware home press also wakes the screen, which the edge swipe cannot.
        await this.pressHardware(name === 'unlock' ? 'home' : name)
    }

    async pressHardware(name) {
        const pending = this.buttons()
        try {
            await (await pending).pressButton(name)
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
            const pending = (async() => {
                const {Services} = await import('appium-ios-remotexpc')
                const service = await Services.startHidIndigoService(this.serial)
                await delay(BUTTON_WARMUP_MS)
                return service
            })()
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
