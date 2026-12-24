import _ from 'lodash'
import db from '../../lib/db/index.js'

const isOperator = value => _.isPlainObject(value) && Object.keys(value).some(key => key.startsWith('$'))
const unknown = operator => {
    throw new Error(`The stand-in for MongoDB does not know ${operator}`)
}

/** What MongoDB makes of an expression such as {$add: ['$price', 1]}. */
const EXPRESSIONS = {
    $add: values => _.sum(values),
    $sum: values => _.sum(values),
    $min: values => _.min(values),
    $max: values => _.max(values),
    $size: value => value.length,
    $not: ([value]) => !value,
    $and: values => values.every(Boolean),
    $eq: ([a, b]) => _.isEqual(a, b),
    $gt: ([a, b]) => a > b,
    $lt: ([a, b]) => a < b,
    $lte: ([a, b]) => a <= b,
    $in: ([value, list]) => list.includes(value),
    $ifNull: ([value, instead]) => value ?? instead,
    $cond: ([condition, yes, no]) => condition ? yes : no,
    $mergeObjects: values => Object.assign({}, ...values),
    $setIntersection: ([a, b]) => _.intersection(a, b),
    $setDifference: ([a, b]) => _.difference(a, b)
}
const evaluate = (expression, record) => {
    if (typeof expression === 'string' && expression.startsWith('$')) {
        return _.get(record, expression.slice(1))
    }
    if (Array.isArray(expression)) {
        return expression.map(part => evaluate(part, record))
    }
    if (!isOperator(expression)) {
        return expression
    }
    const [[operator, value]] = Object.entries(expression)
    return operator === '$literal' ? value : (EXPRESSIONS[operator] || unknown(operator))(evaluate(value, record))
}

const is = (value, wanted) => wanted instanceof RegExp ? wanted.test(value) : _.isEqual(value, wanted)
const has = (value, wanted) =>
    is(value ?? null, wanted) || Array.isArray(value) && value.some(entry => is(entry, wanted))
const CONDITIONS = {
    $eq: has,
    $ne: (value, wanted) => !has(value, wanted),
    $gt: (value, wanted) => value > wanted,
    $in: (value, list) => list.some(wanted => has(value, wanted)),
    $nin: (value, list) => !list.some(wanted => has(value, wanted))
}
const matches = (record, filter = {}) => Object.entries(filter).every(([field, wanted]) => {
    switch (field) {
    case '$and':
        return wanted.every(part => matches(record, part))
    case '$or':
        return wanted.some(part => matches(record, part))
    case '$expr':
        return evaluate(wanted, record)
    default:
        return Object.entries(isOperator(wanted) ? wanted : {$eq: wanted})
            .every(([operator, value]) => (CONDITIONS[operator] || unknown(operator))(_.get(record, field), value))
    }
})

const UPDATES = {
    $set: (record, field, value) => _.set(record, field, value),
    $inc: (record, field, value) => _.set(record, field, _.get(record, field, 0) + value),
    $addToSet: (record, field, value) =>
        _.set(record, field, _.unionWith(_.get(record, field), value?.$each || [value], _.isEqual)),
    $pull: (record, field, value) => _.update(record, field, list => list?.filter(entry => !has(entry, value)))
}
const change = (record, update) => {
    const before = _.cloneDeep(record)
    for (const [operator, fields] of [update].flat().flatMap(Object.entries)) {
        for (const [field, value] of Object.entries(fields)) {
            (UPDATES[operator] || unknown(operator))(record, field, Array.isArray(update) ? evaluate(value, before) : value)
        }
    }
    return !_.isEqual(before, record)
}

/** The part of a MongoDB collection that the models of groups, users and devices use. */
const collection = records => {
    const find = filter => records.filter(record => matches(record, filter))
    const update = (found, changes) => ({
        matchedCount: found.length,
        modifiedCount: found.filter(record => change(record, changes)).length
    })
    const cursor = list => ({
        toArray: async() => _.cloneDeep(list),
        project: () => cursor(list)
    })
    return {
        find: filter => cursor(find(filter)),
        findOne: async filter => _.cloneDeep(find(filter)[0] || null),
        distinct: async(field, filter) => _.uniq(find(filter).map(record => _.get(record, field))),
        aggregate: ([{$match}, {$sample} = {}]) => cursor(find($match).slice(0, $sample?.size)),
        insertOne: async record => ({insertedId: records.push(_.cloneDeep(record))}),
        updateOne: async(filter, changes) => update(find(filter).slice(0, 1), changes),
        updateMany: async(filter, changes) => update(find(filter), changes),
        findOneAndUpdate: async(filter, changes, {returnDocument} = {}) => {
            const [record] = find(filter)
            const before = _.cloneDeep(record || null)
            if (record) {
                change(record, changes)
            }
            return returnDocument === 'after' ? _.cloneDeep(record || null) : before
        },
        findOneAndDelete: async filter => _.remove(records, record => record === find(filter)[0])[0] || null,
        deleteOne: async filter => ({deletedCount: _.remove(records, record => record === find(filter)[0]).length})
    }
}

/**
 * Lets the models work on these records until the test ends.
 *
 * @template {Record<string, object[]>} T
 * @param {import('node:test').TestContext} t
 * @param {T} collections
 * @returns {T} The same records: they show what the models wrote.
 */
export const startFakeMongo = (t, collections) => {
    for (const [name, records] of Object.entries(collections)) {
        const fake = collection(records)
        t.mock.getter(db, name, () => fake)
    }
    t.mock.method(db, 'connect', async() => {})
    t.mock.method(db, 'collection', name => db[name])
    return collections
}
