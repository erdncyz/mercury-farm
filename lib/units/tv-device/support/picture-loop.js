// Nothing changes quickly while there is no picture, and asking keeps the TV busy.
const MISSING_INTERVAL_MS = 2000
// By then most screens show what a key did.
const AFTER_KEY_MS = 200
// One picture can fail while the TV changes from one app to the next.
const FAILURES_UNTIL_TOLD = 3

/**
 * @typedef {{picture: boolean, reason?: string, app?: string, control: boolean}} TvState
 *   `reason` says why there is no picture, `app` what is on the TV instead of the app under test,
 *   and `control` is false while the TV refuses commands
 * @typedef {{show: (image: Buffer) => void, tell: (state: TvState) => void}} Viewer
 */

/** Takes one picture of the TV after the other while somebody watches, for everybody who does. */
export class PictureLoop {

    /** @type {Set<Viewer>} */
    #viewers = new Set()
    #running = false

    /** @type {Buffer | null} */
    #image = null

    /** @type {TvState | null} */
    #state = null

    /** @type {{resume: () => void, dueAt: number, timer: NodeJS.Timeout} | null} */
    #pause = null

    /**
     * @param {{
     *   tv: {
     *     picture: () => Promise<{image?: Buffer, missing?: string, app?: string}>,
     *     pictureIntervalMs: number,
     *     notice: string
     *   },
     *   log: any
     * }} options
     */
    constructor({tv, log}) {
        this.tv = tv
        this.log = log
    }

    /** @param {Viewer} viewer */
    add(viewer) {
        if (this.#viewers.has(viewer)) {
            return
        }
        this.#viewers.add(viewer)
        if (this.#state) {
            viewer.tell(this.#state)
        }
        if (this.#image) {
            viewer.show(this.#image)
        }
        this.#run()
    }

    /** @param {Viewer} viewer */
    delete(viewer) {
        this.#viewers.delete(viewer)
        if (!this.#viewers.size) {
            this.#pause?.resume()
        }
    }

    /** Something was done on the TV, so the next picture should not take long. */
    hurry() {
        const pause = this.#pause
        if (pause && pause.dueAt - performance.now() > AFTER_KEY_MS) {
            this.#sleep(AFTER_KEY_MS, pause.resume)
        }
    }

    #sleep(ms, resume) {
        clearTimeout(this.#pause?.timer)
        this.#pause = {resume, dueAt: performance.now() + ms, timer: setTimeout(resume, ms)}
    }

    /** @param {{reason?: string, app?: string}} [missing] */
    #tell({reason, app} = {}) {
        const state = {picture: !reason, reason, app, control: !this.tv.notice}
        if (JSON.stringify(state) !== JSON.stringify(this.#state)) {
            this.#state = state
            this.#viewers.forEach(viewer => viewer.tell(state))
        }
    }

    async #run() {
        if (this.#running) {
            return
        }
        this.#running = true
        let failures = 0
        while (this.#viewers.size) {
            const startedAt = performance.now()
            let interval = this.tv.pictureIntervalMs
            try {
                const {image, missing, app} = await this.tv.picture()
                failures = 0
                this.#tell(image ? {} : {reason: missing, app})
                if (!image) {
                    this.#image = null
                    interval = MISSING_INTERVAL_MS
                }
                else if (!this.#image?.equals(image)) {
                    this.#image = image
                    this.#viewers.forEach(viewer => viewer.show(image))
                }
            }
            catch (/** @type {any} */ error) {
                failures += 1
                if (failures === FAILURES_UNTIL_TOLD) {
                    this.log.warn('No picture from the TV: %s', error.message)
                    this.#image = null
                    this.#tell({reason: 'failed'})
                }
            }
            await new Promise(resolve => {
                this.#sleep(Math.max(0, interval - (performance.now() - startedAt)), () => {
                    clearTimeout(this.#pause?.timer)
                    this.#pause = null
                    resolve(true)
                })
            })
        }
        this.#running = false
        this.#image = this.#state = null
    }
}
