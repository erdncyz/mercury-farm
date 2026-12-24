import {EventEmitter} from 'events'

interface ChannelOptions {
    timeout: number; // in ms
    alias?: string;
}

interface Channel {
    timeout: number;
    alias?: string;
    lastActivity: number;
    heldUntil: number;
    timer: NodeJS.Timeout | null;
}

/** A channel that stays until it is unregistered. */
const NO_TIMEOUT = 1

class ChannelManager extends EventEmitter {
    private channels: Record<string, Channel>

    constructor() {
        super()
        this.channels = Object.create(null)
    }

    register(id: string, options: ChannelOptions): void {
        const channel: Channel = {
            timeout: options.timeout,
            alias: options.alias,
            lastActivity: Date.now(),
            heldUntil: 0,
            timer: null,
        }

        if (channel.alias) {
            // The alias can only be active for a single channel at a time
            if (this.channels[channel.alias]) {
                throw new Error(
                    `Cannot create alias "${channel.alias}" for "${id}"; the channel already exists`
                )
            }
            this.channels[channel.alias] = channel
        }

        this.channels[id] = channel

        // Set timer with initial check
        this.check(id)
    }

    unregister(id: string): void {
        const channel = this.channels[id]
        if (channel) {
            delete this.channels[id]
            if (channel.timer) {
                clearTimeout(channel.timer)
            }
            if (channel.alias) {
                delete this.channels[channel.alias]
            }
        }
    }

    keepalive(id: string): void {
        const channel = this.channels[id]
        if (channel) {
            channel.lastActivity = Date.now()
        }
    }

    /** Keeps the channel for this long from now, however idle it is. 0 lets only its timeout count again. */
    hold(id: string, duration: number): void {
        const channel = this.channels[id]
        if (channel) {
            channel.heldUntil = Date.now() + duration
            if (channel.timer) {
                clearTimeout(channel.timer)
            }
            this.check(id)
        }
    }

    /** For how long the channel is still held. */
    getHold(id: string): number {
        return Math.max(0, (this.channels[id]?.heldUntil || 0) - Date.now())
    }

    updateTimeout(id: string, timeout: number): void {
        const channel = this.channels[id]
        if (channel && channel.timeout !== NO_TIMEOUT) {
            channel.timeout += timeout
        }
    }

    getTimeout(id: string): number | null {
        const channel = this.channels[id]
        return channel ? channel.timeout : null
    }

    private check(id: string): void {
        const channel = this.channels[id]
        if (!channel) {
            return
        }

        if (channel.timeout === NO_TIMEOUT) {
            return
        }

        const left = Math.max(channel.lastActivity + channel.timeout, channel.heldUntil) - Date.now()

        if (left <= 0) {
            this.unregister(id)
            this.emit('timeout', id)
        }
        else {
            const max32Int = 2147483647 // prevent timeout > Int32
            channel.timer = setTimeout(
                () => this.check(id),
                Math.min(left, max32Int)
            )
        }
    }
}

export default ChannelManager
