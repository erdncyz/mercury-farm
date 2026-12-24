const GRAVITY = [
    'northwest',
    'north',
    'northeast',
    'west',
    'center',
    'east',
    'southwest',
    'south',
    'southeast'
]
export default (function(raw) {
    return GRAVITY.includes(raw) ? raw : 'northwest'
})
