import {NoGroupError} from '../../../../util/grouputil.js'

// Screen clients can arrive just before the ownership notification. Keep that
// grace period bounded, and stop work if the viewer has already disconnected.
export async function authorizeIosScreen({group, email, startSession, isOpen,
    wait = ms => new Promise(resolve => setTimeout(resolve, ms))}) {
    const checkOwner = async() => {
        const owner = await group.get()
        if (owner.email !== email && !group.isAutomation()) {
            throw Object.assign(new Error('Device used by another user'), {code: 1008})
        }
    }

    for (let attempt = 0; ; attempt += 1) {
        if (!isOpen()) {
            return false
        }
        try {
            await checkOwner()
            break
        }
        catch (error) {
            if (!(error instanceof NoGroupError) || attempt >= 6) {
                throw error
            }
            await wait(500)
        }
    }

    if (!isOpen()) {
        return false
    }
    await startSession?.()
    if (!isOpen()) {
        return false
    }
    // Recheck after asynchronous setup in case ownership changed.
    await checkOwner()
    return isOpen()
}

// A screen socket is only one consumer of the device's shared WDA session, which belongs to Appium
// while a test or the Inspector runs.
// Recheck after asynchronous peer cleanup and after restoring orientation.
export function trackIosViewers(group, client, options = {}) {
    let viewers = 0
    let generation = 0
    return () => {
        viewers += 1
        generation += 1
        const automation = group.isAutomation()
        return () => {
            viewers -= 1
            const lastViewer = viewers === 0
            const closingGeneration = generation
            const session = client.sessionId
            return () => lastViewer && !automation && !group.isAutomation() && !options.automating &&
                closingGeneration === generation && Boolean(session) && session === client.sessionId
        }
    }
}
