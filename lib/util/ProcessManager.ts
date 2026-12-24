import logger from './logger.js'
import * as procutil from './procutil.js'
import { ChildProcess } from 'node:child_process'

/**
 * Resource pool for managing reusable resources (e.g., ports)
 */
export class ResourcePool<T> {
    private available: T[]

    constructor(resources: T[]) {
        this.available = [...resources]
    }

    // Allocate resources from the pool
    allocate(count: number): T[] | null {
        if (this.available.length < count) {
            return null
        }
        return this.available.splice(0, count)
    }

    // Return resources back to the pool
    release(resources: T[]): void {
        this.available.push(...resources)
    }

    // Get the number of available resources
    get availableCount(): number {
        return this.available.length
    }
}

export type ProcessState = 'waiting' | 'starting' | 'running'

const RESTART_DELAY_MS = 2000

export interface HealthCheckConfig {
    startupTimeoutMs: number
}

/**
 * Callbacks for process lifecycle events
 */
export interface ProcessCallbacks<TContext = {}, TResources = any> {
    onReady?: (id: string, context: TContext) => void | Promise<void>

    onError?: (id: string, context: TContext, error: Error) => void | Promise<void>

    // Called before process cleanup
    onCleanup?: (id: string, context: TContext) => void | Promise<void>

    // Called for everything that a process says before it is ready
    onMessage?: (id: string, context: TContext, message: any) => void

    // How long a process that ended waits for its next start, in milliseconds
    restartDelay?: (id: string, context: TContext) => number | undefined

    // Factory function to spawn the actual child process
    spawn: (id: string, context: TContext, resources: TResources[]) => ChildProcess | Promise<ChildProcess>
}

export interface ManagedProcess<TContext, TResources> {
    id: string
    state: ProcessState
    startTime: number
    context: TContext
    resources: TResources[]

    // Safe timer - self-clear on process remove or state changes
    timer?: NodeJS.Timeout

    // Internal flag to mark an intentional stop sequence.
    expectedStop?: boolean

    // Incremented on every start() so a superseded spawn can detect it is stale.
    generation?: number

    // Shared by concurrent detach/watchdog/shutdown cleanup requests.
    removalPromise?: Promise<void>
}

export interface ProcessStats {
    total: number
    waiting: string[]
    starting: string[]
    running: string[]
}

/**
 * Generic process manager that handles process lifecycle, state management, and resource allocation
 */
export class ProcessManager<TContext = any, TResources = any> {
    private log = logger.createLogger('process-manager')
    private processes = new Map<string, ManagedProcess<TContext, TResources>>()
    private callbacks: ProcessCallbacks<TContext, TResources>
    private killTimeout: number
    private healthCheckConfig?: HealthCheckConfig
    private resourcePool?: ResourcePool<TResources>

    constructor(
        callbacks: ProcessCallbacks<TContext, TResources>,
        options: {
            killTimeout: number
            healthCheckConfig?: HealthCheckConfig
            resourcePool?: ResourcePool<TResources>
        }
    ) {
        this.callbacks = callbacks
        this.killTimeout = options.killTimeout
        this.healthCheckConfig = options.healthCheckConfig
        this.resourcePool = options.resourcePool
    }

    // Create a new managed process
    async create(
        id: string,
        context: TContext,
        options: {
            initialState?: ProcessState
            resourceCount?: number
        } = {}
    ): Promise<boolean> {
        if (this.processes.has(id)) {
            this.log.warn('Process "%s" already exists', id)
            return false
        }

        // Allocate resources if pool is available
        let resources: TResources[] = []
        if (this.resourcePool && options.resourceCount) {
            const allocated = this.resourcePool.allocate(options.resourceCount)
            if (!allocated) {
                // TODO: emit resource allocation error event
                this.log.error(`Failed to allocate ${options.resourceCount} resources for process "${id}"`)
                return false
            }
            resources = allocated
        }

        const process: ManagedProcess<TContext, TResources> = {
            id,
            state: options.initialState || 'waiting',
            startTime: Date.now(),
            context,
            resources
        }

        this.processes.set(id, process)
        this.log.info('Created process "%s" with state "%s"', id, process.state)

        return true
    }

    // Start a process (spawn child process)
    async start(id: string, force = false): Promise<boolean> {
        const process = this.processes.get(id)
        if (!process) {
            this.log.error('Process "%s" not found', id)
            return false
        }
        if (process.removalPromise) {
            await process.removalPromise
            return false
        }

        if (!force && process.state === 'running') {
            this.log.warn('Process "%s" is already running', id)
            return true
        }

        if (process.timer) {
            clearTimeout(process.timer)
            process.timer = undefined
        }

        process.expectedStop = false
        const generation = (process.generation ?? 0) + 1
        process.generation = generation

        this.log.info('Starting process "%s"', id)
        process.state = 'starting'
        process.startTime = Date.now()

        // Never let a previous child of this managed process outlive the new one;
        // two workers for the same device both consume its input channel.
        await (process as any).terminateHandler?.()

        return new Promise<boolean>(async(resolve) => {
            let childProcess: ChildProcess | null = null
            let isResolved = false

            // It was stopped, removed or started again meanwhile.
            const isOver = () => this.processes.get(id) !== process || process.generation !== generation || process.expectedStop

            const resolveOnce = (value: boolean) => {
                if (!isResolved) {
                    isResolved = true
                    resolve(value)
                }
            }

            const cleanup = () => {
                if (childProcess) {
                    childProcess.removeAllListeners('exit')
                    childProcess.removeAllListeners('error')
                    childProcess.removeAllListeners('message')
                }
            }

            const handleError = async (err: any) => {
                this.log.error('Process "%s" error: %s', id, err.message)
                cleanup()

                if (isOver()) {
                    resolveOnce(false)
                    return
                }
                process.state = 'waiting'

                if (this.callbacks.onError) {
                    await this.callbacks.onError(id, process.context, err)
                }

                // Check if process still exists (might have been removed)
                if (isOver()) {
                    resolveOnce(false)
                    return
                }

                if (err instanceof procutil.ExitError) {
                    this.log.error('Process "%s" died with code %s', id, err.code)
                }

                // Also when there was no child at all: after a crash nobody else tries again.
                const delay = this.callbacks.restartDelay?.(id, process.context) ?? RESTART_DELAY_MS
                this.log.info('Restarting process "%s" in %s seconds', id, delay / 1000)
                await new Promise(r => setTimeout(r, delay))

                if (isOver()) {
                    this.log.info('Restart of process "%s" cancelled (process removed)', id)
                    resolveOnce(false)
                    return
                }
                this.start(id, true).then(resolveOnce)
            }

                const handleReady = async () => {
                    if (isOver()) {
                        resolveOnce(false)
                        return
                    }

                if (process.timer) {
                    clearTimeout(process.timer)
                    process.timer = undefined
                }

                    process.state = 'running'
                    this.log.info('Process "%s" is now running', id)

                if (this.callbacks.onReady) {
                    await this.callbacks.onReady(id, process.context)
                }

                resolveOnce(true)
            }

            try {
                // Spawn the child process
                childProcess = await this.callbacks.spawn(id, process.context, [...process.resources])

                // No terminate handler was installed for this child yet, so kill it here.
                if (isOver()) {
                    this.log.warn('Process "%s" was stopped or replaced while spawning, killing the new child', id)
                    const staleChild = childProcess
                    childProcess = null
                    await this.callbacks.onError?.(id, process.context, new Error('Process stopped while spawning'))
                    await procutil.gracefullyKill(staleChild, this.killTimeout)
                    resolveOnce(false)
                    return
                }

                this.log.info('Spawned process "%s"', id)

                // Set up event listeners
                childProcess.on('exit', (code?: number, signal?: string) => {
                    cleanup()

                    if (isOver()) {
                        resolveOnce(false)
                        return
                    }

                    // TODO: if (isResolved) then emit error
                    if (signal) {
                        this.log.warn('Process "%s" was killed with signal %s', id, signal)
                        handleError(new procutil.ExitError(code ?? 1, signal))
                        return
                    }

                    if (code === 0) {
                        this.log.warn('Process "%s" exited cleanly without stop request, restarting', id)
                        handleError(new procutil.ExitError(code))
                    } else {
                        handleError(new procutil.ExitError(code))
                    }
                })

                childProcess.on('error', (err: Error) => {
                    handleError(err)
                })

                const messageHandler = (message: any) => {
                    if (message === 'ready') {
                        handleReady()
                        childProcess?.removeListener('message', messageHandler)
                    } else if (this.callbacks.onMessage) {
                        this.callbacks.onMessage(id, process.context, message)
                    } else {
                        this.log.warn('Unknown message from process "%s": "%s"', id, message)
                    }
                }

                childProcess.on('message', messageHandler)

                // Store kill function for later. A stop and the next start can wait for the same end.
                const originalChildProcess = childProcess
                let ended: Promise<void> | undefined
                const end = async() => {
                    cleanup()
                    if (originalChildProcess.exitCode !== null || originalChildProcess.signalCode !== null) {
                        return
                    }
                    this.log.info('Gracefully killing process "%s"', id)
                    await procutil.gracefullyKill(originalChildProcess, this.killTimeout)
                }
                this.updateTerminateHandler(id, () => ended ??= end())
            } catch (err: any) {
                this.log.error('Failed to spawn process "%s": %s', id, err.message)
                await handleError(err)
            }
        })
    }

    /**
     * Update the terminate handler for a process.
     * We don't expose the property via TypeScript API,
     * so we access a "non-existent" property.
     */
    private updateTerminateHandler(id: string, handler: () => Promise<void>): void {
        const process = this.processes.get(id)
        if (process) {
            (process as any).terminateHandler = handler
        }
    }

    // Stop a process. It counts as waiting at once: its next start waits for the end of this one.
    async stop(id: string): Promise<void> {
        const process = this.processes.get(id)
        if (!process) {
            this.log.warn('Process "%s" not found, cannot stop', id)
            return
        }

        this.log.info('Stopping process "%s"', id)
        process.expectedStop = true
        this.setState(id, 'waiting')

        // The next start may have a child of its own by the end of the cleanup.
        // We don't expose the property via TypeScript API, so we access a "non-existent" property.
        const {terminateHandler} = process as any
        await this.callbacks.onCleanup?.(id, process.context)
        await terminateHandler?.()
    }

    // Remove a process and release its resources
    async remove(id: string): Promise<void> {
        const process = this.processes.get(id)
        if (!process) {
            this.log.warn('Process "%s" not found, cannot remove', id)
            return
        }

        if (process.removalPromise) {
            return process.removalPromise
        }

        process.removalPromise = (async() => {
            // Do not recycle listening ports while their old worker is alive.
            await this.stop(id)
            if (this.processes.get(id) !== process) {
                return
            }

            if (process.timer) {
                clearTimeout(process.timer)
                process.timer = undefined
            }

            if (this.resourcePool && process.resources.length > 0) {
                this.resourcePool.release(process.resources)
                this.log.info(`Released ${process.resources.length} resources from process "${id}"`)
            }

            this.processes.delete(id)
            this.log.info('Removed process "%s"', id)
        })()
        return process.removalPromise
    }

    // Get a process by ID
    get(id: string): ManagedProcess<TContext, TResources> | undefined {
        return this.processes.get(id)
    }

    // Check if a process exists
    has(id: string): boolean {
        return this.processes.has(id)
    }

    // Whether a process runs or starts. One that failed and waits for its next start counts as well.
    isActive(id: string): boolean {
        const process = this.processes.get(id)
        return !!process?.generation && !process.expectedStop
    }

    // Update process state
    setState(id: string, state: ProcessState): void {
        const process = this.processes.get(id)
        if (process) {
            if (process.timer) {
                clearTimeout(process.timer)
                process.timer = undefined
            }

            process.state = state
            if (state === 'starting' || state === 'waiting') {
                process.startTime = Date.now()
            }
        }
    }

    // Set a safe timer for a process
    setTimer(id: string, timer: NodeJS.Timeout): void {
        const process = this.processes.get(id)
        if (process) {
            if (process.timer) {
                clearTimeout(process.timer)
            }
            process.timer = timer
        }
    }

    // Clear a safe timer for a process
    clearTimer(id: string): void {
        const process = this.processes.get(id)
        if (process?.timer) {
            clearTimeout(process.timer)
            process.timer = undefined
        }
    }

    // Get statistics about all processes
    getStats(): ProcessStats {
        const stats: ProcessStats = {
            total: this.processes.size,
            waiting: [],
            starting: [],
            running: []
        }

        for (const [id, process] of this.processes.entries()) {
            if (process.state === 'running') {
                stats.running.push(id)
            } else if (process.state === 'starting') {
                stats.starting.push(id)
            } else {
                stats.waiting.push(id)
            }
        }

        return stats
    }

    // Check health of all processes and return stuck process IDs
    checkHealth(): string[] {
        if (!this.healthCheckConfig) {
            return []
        }

        const now = Date.now()
        const stuckProcesses: string[] = []

        for (const [id, process] of this.processes.entries()) {
            if (
                process.state === 'starting' &&
                (now - process.startTime) > this.healthCheckConfig.startupTimeoutMs
            ) {
                this.log.warn(
                    'Process "%s" has been stuck in starting state for %s ms',
                    id,
                    now - process.startTime
                )
                stuckProcesses.push(id)
            }
        }

        return stuckProcesses
    }

    // Stop and remove all processes
    async cleanup(): Promise<void> {
        this.log.info('Cleaning up all processes')

        const ids = Array.from(this.processes.keys())
        await Promise.all(ids.map(id => this.remove(id)))

        this.log.info('All processes cleaned up')
    }

    get count(): number {
        return this.processes.size
    }

    get ids(): string[] {
        return Array.from(this.processes.keys())
    }

    // The ones that wait for a worker. Those that were stopped do not.
    get idsWithoutWorker(): string[] {
        return Array.from(this.processes.values())
            .filter(({state, expectedStop}) => state !== 'running' && !expectedStop)
            .map(({id}) => id)
    }
}
