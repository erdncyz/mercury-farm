import { createLogger } from "../util/logger.js";
const allClasses = await import("./wire.js");
const log = createLogger('wire:legacy');
const alerted = new Set();
/** An object made of plain values, not one of the messages, a buffer or a list. */
const isPlainObject = (value) => !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
/**
 * Takes the values in the order of the message's fields, or all of them in one object, as protobufjs did:
 * `new wire.AirplaneSetMessage(true)` or `new wire.AirplaneSetMessage({enabled: true})`.
 *
 * @deprecated Do not use the proxy for the constructor. Import the model directly from wire.ts
 */
export default new Proxy({}, {
    get(target, prop, receiver) {
        const messageType = allClasses[prop];
        if (!messageType) {
            throw new Error(`Unknown message type tried constructing: ${prop.toString()}`);
        }
        if (!alerted.has(messageType.typeName)) {
            alerted.add(messageType.typeName);
            log.debug('Legacy constructor lookup for %s', messageType.typeName);
        }
        const construct = function constructor(...args) {
            const values = args.length === 1 && isPlainObject(args[0]) ? args[0] : Object.fromEntries(messageType.fields.map((field, index) => [field.localName, args[index]]));
            Object.assign(this, messageType.create(values));
        };
        construct.type = messageType;
        return construct;
    }
});
