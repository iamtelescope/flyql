import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { parse, bindParams } from '../src/index.js'
import { Duration } from '../src/core/expression.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

function loadBindTestData() {
    const p = path.join(__dirname, '..', '..', '..', '..', 'tests-data', 'core', 'bind', 'parameters.json')
    return JSON.parse(fs.readFileSync(p, 'utf-8'))
}

function findFirstExpression(node) {
    if (node === null || node === undefined) return null
    if (node.expression !== null && node.expression !== undefined) return node.expression
    return findFirstExpression(node.left) || findFirstExpression(node.right)
}

const bindData = loadBindTestData()

describe('bind() — shared test data', () => {
    for (const tc of bindData.tests) {
        it(tc.name, () => {
            const parser = parse(tc.input)
            if (tc.expected_result === 'success') {
                bindParams(parser.root, tc.params)
                const expr = findFirstExpression(parser.root)
                expect(expr).not.toBeNull()
                expect(expr.value).toEqual(tc.expected_value)
                expect(expr.valueType).toBe(tc.expected_value_type)
            } else if (tc.expected_result === 'error') {
                expect(() => bindParams(parser.root, tc.params)).toThrow(tc.expected_error_contains)
            }
        })
    }
})

describe('bind() — additional cases', () => {
    it('multiple named', () => {
        const parser = parse('a=$x and b=$y')
        bindParams(parser.root, { x: 1, y: 'hello' })
        expect(parser.root.left.expression.value).toBe(1)
        expect(parser.root.right.expression.value).toBe('hello')
    })

    it('IN-list parameters', () => {
        const parser = parse('status in [$x, $y]')
        bindParams(parser.root, { x: 'a', y: 'b' })
        const expr = parser.root.left.expression
        expect(expr.values).toEqual(['a', 'b'])
    })

    it('function parameter (ago)', () => {
        const parser = parse('created=ago($d)')
        bindParams(parser.root, { d: '5m' })
        const fc = parser.root.left.expression.value
        expect(fc.parameterArgs).toEqual([])
        expect(fc.durationArgs.length).toBe(1)
        expect(fc.durationArgs[0].value).toBe(5)
        expect(fc.durationArgs[0].unit).toBe('m')
    })
})

// A Duration goes into SQL as text, so its value must be a small integer and
// its unit one of the known units. See the security audit of 2026-12-06 (F02).
describe('Duration validation', () => {
    it.each([
        ["0 seconds') OR TRUE --", 's'],
        ['5', 's'],
        [true, 's'],
        [1.5, 's'],
        [Infinity, 's'],
        [NaN, 's'],
        [5n, 's'],
        [1_000_000_000, 's'],
        [-1_000_000_000, 's'],
        [5, 'x'],
        [5, 'SECOND) OR TRUE --'],
        [5, undefined],
    ])('rejects value %s with unit %s', (value, unit) => {
        expect(() => new Duration(value, unit)).toThrow(/invalid duration/)
    })

    it('bind rejects a Duration changed after construction', () => {
        const duration = new Duration(5, 's')
        duration.value = "0 seconds') OR TRUE --"
        const parser = parse('created=ago($d)')
        expect(() => bindParams(parser.root, { d: duration })).toThrow(/invalid duration/)
    })

    it.each(['1000000000s', '-1000000000s', ' 5s', '1_0s', '+5s', '5.0s', '\u0665s', 's'])(
        'bind rejects the duration string %j',
        (text) => {
            const parser = parse('created=ago($d)')
            expect(() => bindParams(parser.root, { d: text })).toThrow(/invalid duration/)
        },
    )

    it.each([
        ['999999999s', 999999999],
        ['-5m', -5],
    ])('bind accepts the duration string %j', (text, value) => {
        const parser = parse('created=ago($d)')
        bindParams(parser.root, { d: text })
        expect(parser.root.left.expression.value.durationArgs[0].value).toBe(value)
    })

    // A duration is at most 999,999,999 seconds. A longer one is outside the
    // date range of a database. See the security audit recheck of 2026-12-07
    // (F10).
    it.each(['1654w', '-1654w', '11575d', '277778h', '16666667m', '999999999w'])(
        'bind rejects the duration string %j above the seconds limit',
        (text) => {
            const parser = parse('created=ago($d)')
            expect(() => bindParams(parser.root, { d: text })).toThrow(/duration/)
        },
    )

    it('bind rejects a duration object above the seconds limit', () => {
        const duration = new Duration(1, 'w')
        duration.value = 1654
        const parser = parse('created=ago($d)')
        expect(() => bindParams(parser.root, { d: duration })).toThrow(/too large/)
    })

    it('bind rejects a total of durations above the seconds limit', () => {
        const parser = parse('created=ago($a, $b)')
        expect(() => bindParams(parser.root, { a: '1653w', b: '4d' })).toThrow(/too large/)
    })

    it('bind accepts a total of durations at the seconds limit', () => {
        const parser = parse('created=ago($a, $b)')
        bindParams(parser.root, { a: '1653w', b: '3d' })
        expect(parser.root.left.expression.value.durationArgs).toHaveLength(2)
    })

    it.each([
        [1654, 'w'],
        [-1654, 'w'],
        [11575, 'd'],
    ])('Duration rejects %j%s above the seconds limit', (value, unit) => {
        expect(() => new Duration(value, unit)).toThrow(/too large/)
    })
})
