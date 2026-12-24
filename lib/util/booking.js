/** What a device says about its booking. A duration (in ms) of 0 stands for no booking. */
export const bookingFields = (duration, source = 'manual') => ({
    bookedBefore: duration,
    bookedAt: duration > 0 ? new Date() : null,
    bookingSource: duration > 0 ? source : null
})
