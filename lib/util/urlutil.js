import url from 'url'
export const addParams = function(originalUrl, params) {
    var parsed = url.parse(originalUrl, true)
    parsed.search = null
    for (const [key, value] of Object.entries(params)) {
        parsed.query[key] = value
    }
    return url.format(parsed)
}
