import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { match } from '../../src/matcher/index.js'
import { Evaluator } from '../../src/matcher/evaluator.js'
import { parse } from '../../src/core/parser.js'
import { ColumnSchema } from '../../src/core/column.js'
import { Record } from '../../src/matcher/record.js'
import { RE2JS } from 're2js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const testDataDir = path.join(__dirname, '..', '..', '..', '..', '..', 'tests-data', 'matcher')

const SHARED_FIXTURES = [
    'truthy.json',
    'in.json',
    'not.json',
    'has.json',
    'transformers.json',
    'types.json',
    'regex.json',
    'like.json',
    'date_datetime.json',
    'values_allowlist.json',
    'missing_value_column.json',
]

function loadFixture(filename) {
    return JSON.parse(fs.readFileSync(path.join(testDataDir, filename), 'utf-8'))
}

function runMatcherTestSuite(fixtureName, regexEngine, engineName) {
    const fixture = loadFixture(fixtureName)
    describe(`${fixture.test_suite} (${engineName} regex engine)`, () => {
        for (const tc of fixture.tests) {
            it(tc.name, () => {
                if (tc.columns) {
                    const schema = ColumnSchema.fromPlainObject(tc.columns)
                    const evaluator = new Evaluator({ columns: schema, regexEngine })
                    const ast = parse(tc.query).root
                    const record = new Record(tc.data)
                    if (tc.expected_error_contains) {
                        expect(() => evaluator.evaluate(ast, record)).toThrow(tc.expected_error_contains)
                    } else {
                        expect(evaluator.evaluate(ast, record)).toBe(tc.expected)
                    }
                } else if (tc.expected_error_contains) {
                    expect(() => match(tc.query, tc.data, null, { regexEngine })).toThrow(tc.expected_error_contains)
                } else {
                    expect(match(tc.query, tc.data, null, { regexEngine })).toBe(tc.expected)
                }
            })
        }
    })
}

describe('Matcher', () => {
    // Each shared case runs with the RE2 engine and with the native opt-out.
    // The shared data has only patterns that the two engines read the same way.
    for (const [engineName, regexEngine] of [
        ['RE2JS', RE2JS],
        ['native', 'native'],
    ]) {
        for (const fixtureName of SHARED_FIXTURES) {
            runMatcherTestSuite(fixtureName, regexEngine, engineName)
        }
    }

    describe('basic matching', () => {
        it('matches string equals', () => {
            expect(match("name='alice'", { name: 'alice' })).toBe(true)
            expect(match("name='bob'", { name: 'alice' })).toBe(false)
        })

        it('matches number comparison', () => {
            expect(match('count>10', { count: 42 })).toBe(true)
            expect(match('count>10', { count: 5 })).toBe(false)
        })

        it('matches regex', () => {
            expect(match("message~'hello.*'", { message: 'hello world' }, null, { regexEngine: RE2JS })).toBe(true)
            expect(match("message~'hello.*'", { message: 'goodbye' }, null, { regexEngine: RE2JS })).toBe(false)
        })

        it('matches nested JSON path', () => {
            const data = { meta: '{"region":"us-east","location":{"city":"NYC"}}' }
            expect(match("meta.region='us-east'", data)).toBe(true)
            expect(match("meta.location.city='NYC'", data)).toBe(true)
            expect(match("meta.location.city='London'", data)).toBe(false)
        })

        it('matches boolean logic', () => {
            expect(match('a=1 and b=2', { a: 1, b: 2 })).toBe(true)
            expect(match('a=1 and b=2', { a: 1, b: 3 })).toBe(false)
            expect(match('a=1 or b=2', { a: 1, b: 3 })).toBe(true)
        })

        it('matches negation', () => {
            expect(match('not active', { active: '' })).toBe(true)
            expect(match('not active', { active: 'yes' })).toBe(false)
        })
    })

    describe('column-to-column comparison', () => {
        it('simple column match', () => {
            expect(match('field=other', { field: 'hello', other: 'hello' })).toBe(true)
            expect(match('field=other', { field: 'hello', other: 'world' })).toBe(false)
        })

        it('column not equals', () => {
            expect(match('field!=other', { field: 'hello', other: 'world' })).toBe(true)
            expect(match('field!=other', { field: 'hello', other: 'hello' })).toBe(false)
        })

        it('numeric column comparison', () => {
            expect(match('count>threshold', { count: 10, threshold: 5 })).toBe(true)
            expect(match('count>threshold', { count: 3, threshold: 5 })).toBe(false)
        })

        it('dot-path column reference', () => {
            expect(match('field=nested.value', { field: 'x', nested: { value: 'x' } })).toBe(true)
            expect(match('field=nested.value', { field: 'x', nested: { value: 'y' } })).toBe(false)
        })

        it('column ref not in data falls back to literal', () => {
            expect(match('field=unknown', { field: 'unknown' })).toBe(true)
            expect(match('field=unknown', { field: 'other' })).toBe(false)
        })
    })
})
