// The callers give up after 30 seconds as well.
const TIMEOUT_MS = 30_000

/**
 * The requests to Mercury's app on the device that wait for their answer. One that gets none fails: the start of a
 * worker would wait for it forever.
 */
export function createPendingRequests() {

    /** @type {Map<number, {resolve: (value: any) => void, reject: (error: Error) => void, timer: NodeJS.Timeout}>} */
    const requests = new Map()

    /** @param {number} id */
    const take = id => {
        const request = requests.get(id)
        requests.delete(id)
        clearTimeout(request?.timer)
        return request
    }

    return {

        /**
         * @param {number} id
         * @returns {Promise<any>}
         */
        add(id) {
            return new Promise((resolve, reject) => {
                const timer = setTimeout(
                    () => take(id)?.reject(new Error('Mercury\'s app on the device did not answer')), TIMEOUT_MS
                )
                requests.set(id, {resolve, reject, timer})
            })
        },

        /**
         * @param {number} id
         * @param {any} value
         */
        answer(id, value) {
            take(id)?.resolve(value)
        },

        /** @param {Error} error */
        failAll(error) {
            for (const id of requests.keys()) {
                take(id)?.reject(error)
            }
        }
    }
}
