import {RokuTv} from './roku.js'
import {WebosTv} from './webos.js'

/** The TVs Mercury reaches over the network, by the name used in its settings and options. */
export const TV_KINDS = {webos: WebosTv, roku: RokuTv}

/** @typedef {keyof typeof TV_KINDS} TvKind */

/**
 * @param {TvKind} kind
 * @param {{host: string, secret?: string, store: import('../support/tv-store.js').TvStore, ports?: object}} options
 * @returns {WebosTv | RokuTv}
 */
export const createTv = (kind, options) => new TV_KINDS[kind](options)
