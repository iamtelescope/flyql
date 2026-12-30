import { describe, it, expect } from 'vitest'
import { Parameter, bindParams, parameters, parse } from '../../src/index.js'
import { Evaluator, Record, match } from '../../src/matcher/index.js'
import { DIALECTS, bindCase, firstExpression, loadCases } from './helpers.js'

describe('parameters()', () => {
    it.each(loadCases('enumerate'))('$name', (testCase) => {
        const refs = parameters(parse(testCase.input).root, { interpolate: testCase.interpolate })
        expect(refs.map(({ name, positional, location }) => ({ name, positional, location }))).toEqual(
            testCase.expected,
        )
        if (testCase.expected_ranges) {
            expect(refs.map((r) => (r.range ? [r.range.start, r.range.end] : null))).toEqual(testCase.expected_ranges)
        }
    })

    it('has no parameters after bind and for an empty tree', () => {
        const root = parse('a|split($s) in $xs and b = $x and c in [$y]').root
        bindParams(root, { s: ',', xs: [1], x: 1, y: 2 })
        expect(parameters(root)).toEqual([])
        expect(parameters(null)).toEqual([])
    })
})

describe('allowUnused', () => {
    it.each(loadCases('bind_options'))('$name', (testCase) => {
        bindCase(testCase, { allowUnused: testCase.allow_unused })
    })
})

describe('a parameter as the whole list', () => {
    it.each(loadCases('list'))('$name', (testCase) => {
        const expr = bindCase(testCase)
        if (expr === null) return
        expect(expr.values).toEqual(testCase.expected_values)
        expect(expr.valuesTypes || []).toEqual(testCase.expected_values_types)
        // The same as the expression of a literal list.
        const literal = firstExpression(parse('a in [1]').root)
        expect(expr.value).toBe(literal.value)
        expect(expr.valueType).toBe(literal.valueType)
    })

    it('has a text form', () => {
        expect(String(firstExpression(parse('host not in $x').root))).toBe('host not in $x')
    })
})

describe('parameters in transformer arguments', () => {
    it.each(loadCases('transformer_args'))('$name', (testCase) => {
        const expr = bindCase(testCase)
        if (expr !== null) {
            expect(expr.key.transformers[0].arguments).toEqual(testCase.expected_arguments)
        }
    })

    it('parses to Parameter objects', () => {
        const expr = firstExpression(parse("a|f($x, ${1}, '$y') = 1").root)
        expect(expr.key.transformers[0].arguments).toEqual([new Parameter('x', false), new Parameter('1', true), '$y'])
    })
})

describe.each(DIALECTS)('$name', ({ where }) => {
    it.each([
        ['host in $x', ['a', "b'c"], `host in ['a', "b'c"]`],
        ['host not in $x', ['a'], "host not in ['a']"],
        ['code in $x', [1, 2], 'code in [1, 2]'],
        ['host in $x', [], 'host in []'],
        ['not code in $x', [1], 'not code in [1]'],
        ["tags|split($x) has 'x'", ';', "tags|split(';') has 'x'"],
        ["tags|split($x) has 'x'", "'", `tags|split("'") has 'x'`],
        ["tags|split($x) has 'x'", '\\', `tags|split("\\\\") has 'x'`],
        ["tags|split($x) has 'x'", "') OR 1=1 --", `tags|split("') OR 1=1 --") has 'x'`],
    ])('%s with %j gives the SQL of the literal', (query, x, literal) => {
        expect(where(bindParams(parse(query).root, { x }))).toBe(where(parse(literal).root))
    })

    it.each([
        ['host in $x', "unbound parameter '$x'"],
        ["tags|split($x) has 'x'", "unbound parameter '$x' in transformer argument"],
        ['tags|split($x)', "unbound parameter '$x' in transformer argument"],
        ['not tags|split($x)', "unbound parameter '$x' in transformer argument"],
    ])('refuses %s', (query, message) => {
        expect(() => where(parse(query).root)).toThrow(message)
    })
})

describe('matcher', () => {
    it.each([
        ['host in $x', "unbound parameter '$x'"],
        ["tags|split($x) has 'x'", "unbound parameter '$x' in transformer argument"],
    ])('refuses %s', (query, message) => {
        expect(() => match(query, { host: 'a', tags: 'a' })).toThrow(message)
    })

    it('uses the bound values', () => {
        const root = parse("tags|split($s) has 'b' and host in $h").root
        bindParams(root, { s: ';', h: ['x', 'y'] })
        expect(new Evaluator().evaluate(root, new Record({ tags: 'a;b', host: 'y' }))).toBe(true)
        expect(new Evaluator().evaluate(root, new Record({ tags: 'a,b', host: 'y' }))).toBe(false)
    })
})
