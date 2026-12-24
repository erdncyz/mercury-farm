import { MessageType } from "@protobuf-ts/runtime";
import { createLogger } from "../util/logger.ts";
const allClasses = await import('./wire.ts')


const log = createLogger('wire:legacy')

interface UnknownMessage<T extends object> {
    new(...args: unknown[]): T
    type: MessageType<T>
}

const alerted = new Set<string>()

/** An object made of plain values, not one of the messages, a buffer or a list. */
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype

/**
 * Takes the values in the order of the message's fields, or all of them in one object, as protobufjs did:
 * `new wire.AirplaneSetMessage(true)` or `new wire.AirplaneSetMessage({enabled: true})`.
 *
 * @deprecated Do not use the proxy for the constructor. Import the model directly from wire.ts
 */
export default new Proxy({} as Record<string, UnknownMessage<object>>, {
    get(target, prop, receiver) {
        const messageType = (allClasses as any)[prop] as MessageType<object>
        if (!messageType) {
            throw new Error(`Unknown message type tried constructing: ${prop.toString()}`)
        }
        if (!alerted.has(messageType.typeName)) {
            alerted.add(messageType.typeName)
            log.debug('Legacy constructor lookup for %s', messageType.typeName)
        }
        const construct = function constructor(this: any, ...args: unknown[]) {
            const values = args.length === 1 && isPlainObject(args[0]) ? args[0] : Object.fromEntries(
                messageType.fields.map((field, index) => [field.localName, args[index]])
            )
            Object.assign(this, messageType.create(values))
        }
        construct.type = messageType
        return construct
    }
})
