const queues = new Map()

/**
 * Runs the tasks of one kind one after the other, in the order in which they come.
 *
 * @template T
 * @param {string} kind
 * @param {() => T | Promise<T>} task
 * @returns {Promise<T>}
 */
export const inOrder = (kind, task) => {
    const next = Promise.resolve(queues.get(kind)).then(task)
    const tail = next.then(() => {}, () => {}).then(() => {
        if (queues.get(kind) === tail) {
            queues.delete(kind)
        }
    })
    queues.set(kind, tail)
    return next
}
