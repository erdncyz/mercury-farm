// iOS 27's native screen stream and Fast Input reach the app layer only. A
// SpringBoard alert (a permission prompt, for example) is neither shown in the
// stream nor reachable by injected touches, so the phone looks frozen to the
// viewer while it waits for an answer. WebDriverAgent sees and answers those
// alerts, so a check borrows the automation runner for as long as an alert is
// open and gives input back once it is gone.

const REQUEST_TIMEOUT_MS = 15000
const HOLD_MS = 60000
const SETTLE_MS = 800

export class SystemAlerts {

    /**
     * @param {{active?: unknown, baseUrl: string, start: () => Promise<unknown>, stop: () => Promise<unknown>}} runner
     * @param {{fetch?: typeof fetch, holdMs?: number, settleMs?: number, onChange?: (state: any) => void}} [deps]
     */
    constructor(runner, deps = {}) {
        this.runner = runner
        this.fetch = deps.fetch || globalThis.fetch
        this.holdMs = deps.holdMs ?? HOLD_MS
        this.settleMs = deps.settleMs ?? SETTLE_MS
        this.onChange = deps.onChange || (() => {})
        this.owned = false
        this.sessionId = null

        /** @type {ReturnType<typeof setTimeout> | null} */
        this.holdTimer = null
        this.tail = Promise.resolve()
        this.state = {state: 'none'}
    }

    // One operation at a time: a check and a press must not race for WDA.
    queue(task) {
        const result = this.tail.then(task)
        this.tail = result.catch(() => {})
        return result
    }

    publish(state) {
        this.state = state
        this.onChange(state)
        return state
    }

    async request(method, path, body) {
        const init = {method, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)}
        if (body) {
            Object.assign(init, {headers: {'content-type': 'application/json'}, body: JSON.stringify(body)})
        }
        const response = await this.fetch(`${this.runner.baseUrl}${path}`, init)
        const json = await response.json().catch(() => ({}))
        return {ok: response.ok && !json?.value?.error, value: json?.value, json}
    }

    async ensureWda() {
        if (this.sessionId) {
            return
        }
        // An Inspector/Appium run already owns WDA: use it, and leave it running.
        this.owned = !this.runner.active
        await this.runner.start()
        const session = await this.request('POST', '/session', {capabilities: {}})
        this.sessionId = session.json?.sessionId || session.value?.sessionId || null
    }

    async read() {
        const text = await this.request('GET', '/alert/text')
        if (!text.ok || typeof text.value !== 'string' || !text.value.trim()) {
            return null
        }
        let buttons = []
        if (this.sessionId) {
            const listed = await this.request('GET', `/session/${this.sessionId}/wda/alert/buttons`)
            if (listed.ok && Array.isArray(listed.value)) {
                // WDA lists some controls twice (the precise-location switch, for one).
                buttons = [...new Set(listed.value.filter(name => typeof name === 'string' && name))]
            }
        }
        return {text: text.value.trim(), buttons}
    }

    clearHold() {
        if (this.holdTimer) {
            clearTimeout(this.holdTimer)
            this.holdTimer = null
        }
    }

    async settle(found) {
        this.clearHold()
        if (!found) {
            await this.release()
            return this.publish({state: 'none'})
        }
        // Nobody answered: hand input back rather than hold WDA for ever.
        this.holdTimer = setTimeout(() => {
            this.queue(async() => {
                await this.release()
                this.publish({state: 'none'})
            }).catch(() => {})
        }, this.holdMs)
        this.holdTimer.unref?.()
        return this.publish({state: 'open', ...found})
    }

    check() {
        return this.queue(async() => {
            this.publish({state: 'checking'})
            try {
                await this.ensureWda()
                return await this.settle(await this.read())
            }
            catch (error) {
                await this.release()
                return this.publish({state: 'error', message: error instanceof Error ? error.message : String(error)})
            }
        })
    }

    /** @param {string} name the alert button's label */
    press(name) {
        return this.queue(async() => {
            if (this.state.state !== 'open') {
                return this.state
            }
            if (typeof name !== 'string' || !name || (this.state.buttons.length && !this.state.buttons.includes(name))) {
                throw new Error('Unknown alert button')
            }
            this.publish({...this.state, state: 'pressing'})
            try {
                await this.ensureWda()
                const path = this.sessionId ? `/session/${this.sessionId}/alert/accept` : '/alert/accept'
                const pressed = await this.request('POST', path, {name})
                if (!pressed.ok) {
                    throw new Error(pressed.value?.message || 'The alert did not accept the press')
                }
                await new Promise(resolve => setTimeout(resolve, this.settleMs))
                // One prompt often follows another (location, then notifications).
                return await this.settle(await this.read())
            }
            catch (error) {
                await this.release()
                return this.publish({state: 'error', message: error instanceof Error ? error.message : String(error)})
            }
        })
    }

    async release() {
        this.clearHold()
        const sessionId = this.sessionId
        this.sessionId = null
        if (sessionId) {
            await this.request('DELETE', `/session/${sessionId}`).catch(() => {})
        }
        if (this.owned) {
            this.owned = false
            await this.runner.stop()
        }
    }

    /** Drop any hold, for example when the user leaves the device. */
    reset() {
        return this.queue(async() => {
            await this.release()
            this.state = {state: 'none'}
        })
    }
}
