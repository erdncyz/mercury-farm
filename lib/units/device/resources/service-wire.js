import protobuf from 'protobufjs'

/**
 * The messages and enums of STFService, the app that Mercury installs on Android devices. A message takes its
 * values in the order of its fields, or all of them in one object:
 *
 *     new wire.SetRotationRequest(90, true).encode()
 *     wire.GetVersionResponse.decode(buffer).version
 *
 * @param {string} file
 * @returns {Record<string, any>}
 */
export function loadServiceWire(file) {
    const root = new protobuf.Root().loadSync(file, {keepCase: true})
    const namespace = /** @type {protobuf.Namespace} */ (root.lookup('jp.co.cyberagent.stf.proto'))

    return Object.fromEntries(namespace.nestedArray.map(entry => [
        entry.name, entry instanceof protobuf.Enum ? entry.values : messageClass(entry)
    ]))
}

function messageClass(type) {
    return class {
        constructor(...values) {
            const [first] = values
            this.values = values.length === 1 && first?.constructor === Object ? first : Object.fromEntries(
                values.map((value, i) => [type.fieldsArray[i].name, value])
            )
        }

        encode() {
            const message = type.create(this.values)
            // The check of protobufjs takes the default of a type for a value that was left out.
            const missing = type.fieldsArray.find(({name, required}) => required && !Object.hasOwn(message, name))
            const problem = missing ? `${missing.name} is missing` : type.verify(message)
            if (problem) {
                throw new Error(`${type.name}: ${problem}`)
            }
            return type.encode(message).finish()
        }

        static decode(data) {
            return plain(type, type.decode(data))
        }
    }
}

// A value that the app did not send is null, not the default of its type.
function plain(type, message) {
    return Object.fromEntries(type.fieldsArray.map(({name, repeated, resolvedType}) => {
        const convert = value => resolvedType instanceof protobuf.Type ? plain(resolvedType, value) : value
        if (repeated) {
            return [name, message[name].map(convert)]
        }
        return [name, Object.hasOwn(message, name) ? convert(message[name]) : null]
    }))
}
