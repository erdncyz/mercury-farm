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
    await startSession()
    if (!isOpen()) {
        return false
    }
    // Starting XCTest can take time. Do not authorize a viewer whose ownership
    // was released or transferred while the session was starting.
    await checkOwner()
    return isOpen()
}
