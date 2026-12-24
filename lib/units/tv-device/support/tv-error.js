/**
 * A failure the page or the provider reacts to. `code` tells them which one it is and the
 * message says what to do about it, for logs and for everything that shows text as it is.
 */
export class TvError extends Error {

    /**
     * @param {string} code
     * @param {string} message
     */
    constructor(code, message) {
        super(message)
        this.name = 'TvError'
        this.code = code
    }
}

export const TV_ERRORS = {
    // The TV asks its viewer whether Mercury may connect.
    PAIRING_NEEDED: 'TV_PAIRING_NEEDED',
    PAIRING_REFUSED: 'TV_PAIRING_REFUSED',
    PAIRING_EXPIRED: 'TV_PAIRING_EXPIRED',
    // The settings have no developer password or passphrase for this TV.
    SETUP_REQUIRED: 'TV_SETUP_REQUIRED',
    // They have one, but the TV does not take it.
    SETUP_REFUSED: 'TV_SETUP_REFUSED',
    // Developer mode is off, or its time ran out.
    DEVELOPER_MODE_OFF: 'TV_DEVELOPER_MODE_OFF',
    // The TV takes no commands from the network.
    CONTROL_REFUSED: 'TV_CONTROL_REFUSED',
    // It takes them, but not this one.
    COMMAND_REFUSED: 'TV_COMMAND_REFUSED',
    INVALID_PACKAGE: 'TV_INVALID_PACKAGE',
    NOT_CONNECTED: 'TV_NOT_CONNECTED'
}
