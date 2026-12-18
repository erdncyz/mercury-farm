import syrup from '@devicefarmer/stf-syrup'
import lifecycle from '../../../../util/lifecycle.js'
import {getUri} from '../util/iosutil.js'
import group from '../../../base-device/plugins/group.js'
import WDAService from './WDAService.js'

// Appium owns the XCTest session. Mercury only manages its runner and proxy.
export class AutomationRunner {
    constructor(options, group, create = () => new WDAService(options.wdaPath)) {
        this.options = options
        this.group = group
        this.create = create

        /** @type {(() => void) | undefined} */
        this.onExit = undefined
        this.baseUrl = getUri(options.wdaHost, options.wdaPort)
        this.previous = Promise.resolve()
    }

    async start() {
        if (this.active) {
            return this.active.ready
        }
        const {serial, isSimulator, wdaPort, mjpegPort} = this.options
        const controller = new AbortController()
        const run = this.active = {controller, service: this.create()}
        this.options.automating = true
        const timer = setTimeout(() => controller.abort(new Error('WDA startup timeout')), 110000)
        const keepalive = setInterval(() => this.group.keepalive(), 5000)
        const launch = async() => {
            await this.previous
            controller.signal.throwIfAborted()
            await this.group.get()
            controller.signal.throwIfAborted()
            await this.options.releaseInput?.()
            controller.signal.throwIfAborted()
            await run.service.start(serial, isSimulator ? wdaPort : undefined, isSimulator ? mjpegPort : undefined, controller.signal)
            controller.signal.throwIfAborted()
        }
        run.service.onUnexpectedExit = () => {
            if (this.active === run) {
                this.onExit?.()
            }
        }
        const cancelled = new Promise((_, reject) => {
            controller.signal.addEventListener('abort', () => reject(controller.signal.reason), {once: true})
        })
        run.ready = Promise.race([launch(), cancelled]).finally(() => {
            clearTimeout(timer)
            clearInterval(keepalive)
        })
        return run.ready
    }

    stop() {
        const run = this.active
        if (!run) {
            return this.previous
        }
        this.active = null
        run.controller.abort()
        this.previous = run.service.cleanup(this.options.serial).finally(() => {
            if (!this.active) {
                this.options.automating = false
                this.options.warmInput?.()
            }
        })
        return this.previous
    }
}

export default syrup.serial().dependency(group).define((options, group) => {
    if (options.manualWda) {
        // The legacy worker already runs WDA for manual control; share it.
        return {baseUrl: getUri(options.wdaHost, options.wdaPort), start: async() => {}, stop: async() => {}}
    }
    const runner = new AutomationRunner(options, group)
    lifecycle.observe(() => runner.stop())
    return runner
})
