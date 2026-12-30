import { describe, it, expect } from 'vitest'
import { ColumnSchema, parse } from '../../src/index.js'
import { Evaluator, Record } from '../../src/matcher/index.js'

describe('two columns with Date objects', () => {
    const columns = ColumnSchema.fromPlainObject({ a: { type: 'datetime' }, b: { type: 'datetime' } })
    const matches = (query, a, b) =>
        new Evaluator({ columns }).evaluate(parse(query).root, new Record({ a: new Date(a), b: new Date(b) }))

    it.each([
        ['a = b', true],
        ['a != b', false],
        ['a in [b]', true],
        ['a not in [b]', false],
    ])('%s', (query, expected) => {
        expect(matches(query, 1000, 1000)).toBe(expected)
        expect(matches(query, 1000, 2000)).toBe(!expected)
    })
})
