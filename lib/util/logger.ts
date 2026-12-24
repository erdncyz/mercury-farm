import {printf} from 'fast-printf'
import {EventEmitter} from 'events'
import chalk from 'chalk'

export enum LogLevel {
    DEBUG = 1,
    VERBOSE = 2,
    INFO = 3,
    IMPORTANT = 4,
    WARNING = 5,
    ERROR = 6,
    FATAL = 7,
}

const innerLogger = new EventEmitter()

const loggerUrl = import.meta.url
const rootUrl = new URL('../../', loggerUrl)
const rootPath = decodeURIComponent(rootUrl.pathname)

// Stored logs should not reveal where Mercury is installed.
const withoutRoot = (text: string): string => text.replaceAll(rootUrl.href, '').replaceAll(rootPath, '')

// internalError() logs for the API code that calls it, so that is the place to show.
const findOrigin = (): string | undefined => {
    const frame = new Error().stack?.split('\n').slice(1)
        .find(line => !line.includes(loggerUrl) && !line.includes('node:') && !line.includes('internalError ('))
    return frame && withoutRoot(frame).match(/([^\s(]+:\d+):\d+\)?$/)?.[1]
}

const describeErrors = (args: unknown[]): string | undefined => {
    const stacks: string[] = []
    for (const arg of args) {
        let error = arg
        for (let depth = 0; error instanceof Error && depth < 4; depth++) {
            stacks.push((depth ? 'Caused by: ' : '') + withoutRoot(error.stack || String(error)))
            error = error.cause
        }
    }
    return stacks.length ? stacks.join('\n') : undefined
}

type BuildLog<
  N extends number,
  S extends any[] = [] // counter
> =
  S['length'] extends N
    ? [string, []] // base: just string + no args
    : [`${BuildLog<N, [...S, any]>[0]}%s${string}`, [...BuildLog<N, [...S, any]>[1], any]];

type NLog<T extends number> = [BuildLog<T>[0], ...BuildLog<T>[1]]

type LogArguments = NLog<0> | NLog<1> | NLog<2> | NLog<3> | NLog<4>

export interface LogEntry {
    unit: string;
    timestamp: Date;
    priority: LogLevel;
    tag: string;
    pid: number;
    identifier: string;
    args: LogArguments;
    message?: string;
    /** Where a warning or worse was logged from, as "lib/units/api/index.js:42". */
    origin?: string;
    /** Stacks of the errors passed to a warning or worse, causes included. */
    details?: string;
}

export class Log extends EventEmitter {
    private tag: string
    private localIdentifier: string | null = null

    // Track stdout backpressure state
    private static stdoutBlocked = false
    private static pendingWrites: string[] = []
    private static drainListenerAttached = false

    private static readonly unitColors: Record<string, chalk.ChalkChain[]> = {
        websocket: [chalk.gray, chalk.bgBlack],
        'groups-engine': [chalk.gray, chalk.bgBlack],
        poorxy: [chalk.gray, chalk.bgBlack],
        api: [chalk.green, chalk.bgGreen],
        triproxy: [chalk.magenta, chalk.bgMagenta],
        processor: [chalk.red, chalk.bgRed],
        provider: [chalk.blue, chalk.bgBlue],
        device: [chalk.cyan, chalk.bgCyan],
    }

    private static readonly names: Record<LogLevel, string> = {
        [LogLevel.DEBUG]: 'DBG',
        [LogLevel.VERBOSE]: 'VRB',
        [LogLevel.INFO]: 'INF',
        [LogLevel.IMPORTANT]: 'IMP',
        [LogLevel.WARNING]: 'WRN',
        [LogLevel.ERROR]: 'ERR',
        [LogLevel.FATAL]: 'FTL',
    }

    private static readonly styles = {
        [LogLevel.DEBUG]: 'grey',
        [LogLevel.VERBOSE]: 'cyan',
        [LogLevel.INFO]: 'green',
        [LogLevel.IMPORTANT]: 'magenta',
        [LogLevel.WARNING]: 'yellow',
        [LogLevel.ERROR]: 'red',
        [LogLevel.FATAL]: 'red',
    } as const

    constructor(tag: string) {
        super()
        this.tag = tag
    }

    setLocalIdentifier(identifier: string): void {
        this.localIdentifier = identifier
    }

    debug(...args: LogArguments): void {
        this._write(this._entry(LogLevel.DEBUG, args))
    }

    verbose(...args: LogArguments): void {
        this._write(this._entry(LogLevel.VERBOSE, args))
    }

    info(...args: LogArguments): void {
        this._write(this._entry(LogLevel.INFO, args))
    }

    important(...args: LogArguments): void {
        this._write(this._entry(LogLevel.IMPORTANT, args))
    }

    warn(...args: LogArguments): void {
        this._write(this._entry(LogLevel.WARNING, args))
    }

    error(...args: LogArguments): void {
        this._write(this._entry(LogLevel.ERROR, args))
    }

    fatal(...args: LogArguments): void {
        this._write(this._entry(LogLevel.FATAL, args))
    }

    private _entry(priority: LogLevel, args: LogArguments): LogEntry {
        const isProblem = priority >= LogLevel.WARNING
        return {
            unit: globalLogger.unit,
            timestamp: new Date(),
            priority,
            tag: this.tag,
            pid: process.pid,
            identifier: this.localIdentifier || '*',
            args,
            origin: isProblem ? findOrigin() : undefined,
            details: isProblem ? describeErrors(args) : undefined
        }
    }

    private _format(entry: LogEntry): string {
        const args = entry.args as [string, ...any[]]
        // printf turns a bare Error into an empty line.
        const first: unknown = args[0]
        entry.message = first instanceof Error ? String(first) : printf(...args)
        const [fg, bg] = Log.unitColors[entry.unit] ?? [chalk.yellow, chalk.bgYellow]
        return (
            `${chalk.grey(entry.timestamp.toJSON())} ${fg(bg(entry.unit))} ${this._name(entry.priority)}/${chalk.bold(entry.tag)} ${entry.pid} [${entry.identifier}] ${entry.message}\n`
        )
    }

    private _name(priority: LogLevel): string {
        const name = Log.names[priority]
        const color = Log.styles[priority]
        return chalk[color](name)
    }

    private _write(entry: LogEntry): void {
        if (!entry.args[0]) {
            return
        }
        const output = this._format(entry)

        // Emit events immediately
        this.emit('entry', entry)
        innerLogger.emit('entry', entry)

        // Handle stdout backpressure
        if (Log.stdoutBlocked) {
            // If stdout is blocked, queue the output
            Log.pendingWrites.push(output)
            return
        }

        // Try to write directly to stdout
        const success = process.stdout.write(output)
        if (!success) {
            // stdout buffer is full, set up drain listener if not already done
            Log.stdoutBlocked = true
            Log.setupDrainListener()
        }
    }

    private static setupDrainListener(): void {
        if (Log.drainListenerAttached) {
            return
        }

        Log.drainListenerAttached = true
        process.stdout.once('drain', () => {
            Log.drainListenerAttached = false
            Log.stdoutBlocked = false

            // Flush any pending writes
            while (Log.pendingWrites.length > 0) {
                const output = Log.pendingWrites.shift()!
                const success = process.stdout.write(output)
                if (!success) {
                    // stdout is blocked again
                    Log.stdoutBlocked = true
                    Log.setupDrainListener()
                    break
                }
            }
        })
    }
}
export const createLogger = (tag: string): Log => {
    return new Log(tag)
}

class Logger {
    Level = LogLevel
    unit = 'unknown'
    globalIdentifier = '*'
    createLogger = createLogger

    setGlobalIdentifier(identifier: string) {
        this.globalIdentifier = identifier
        return this
    }

    on = innerLogger.on.bind(innerLogger)
}


const globalLogger = new Logger()

const consoleLogger = createLogger('console')
console.log = consoleLogger.info.bind(consoleLogger)
console.error = (...args: any[]) => {
    // Node.js reports its own warnings here. They are notes for developers, no errors of the farm.
    const warning = /^\(node:\d+\) (?:\[\w+\] )?(\w*Warning): /.exec(String(args[0]))
    const level = !warning ? 'error' : warning[1] === 'DeprecationWarning' ? 'debug' : 'warn'
    consoleLogger[level](...args as [any])
}

export default globalLogger
