// How long a browser may keep each kind of UI file. Mercury servers are often on
// slow or lossy links, so files that cannot change are never asked for again.

const DAY = 24 * 60 * 60
const YEAR = 365 * DAY

/**
 * @param {string} path the served file's path on disk
 * @returns {string | null} a Cache-Control value, or null for serve-static's default
 */
export function staticCacheControl(path) {
    const file = path.replace(/\\/g, '/')
    if (file.endsWith('.html')) {
        return 'no-store, no-cache, must-revalidate, private'
    }
    // Vite puts a content hash in every file name under dist/assets.
    if (/\/dist\/assets\//.test(file)) {
        return `public, max-age=${YEAR}, immutable`
    }
    // Device pictures and translations keep their names across releases: reuse
    // them for a day, then refresh in the background while showing the old copy.
    if (/\/dist\/(devices|locales)\//.test(file)) {
        return `public, max-age=${DAY}, stale-while-revalidate=${7 * DAY}`
    }
    return null
}
