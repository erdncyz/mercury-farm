const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|::1?)$/i

/**
 * Where a forwarded port leads. Somebody who writes "localhost" on the page means the own computer,
 * not the one Mercury runs on.
 *
 * @param {string | undefined} host what the page sent
 * @param {string} userIp the address the page was opened from
 */
export default (host, userIp) => {
    const target = String(host ?? '').trim().replace(/^\[(.+)]$/, '$1')
    return !target || LOOPBACK.test(target) ? userIp.replace(/^::ffff:(?=\d+\.)/i, '') : target
}
