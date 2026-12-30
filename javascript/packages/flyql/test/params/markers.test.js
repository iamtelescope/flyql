import { describe, it, expect } from 'vitest'
import {
    Column,
    ColumnRef,
    ColumnSchema,
    Modifier,
    Type,
    Unset,
    bindParams,
    defaultModifierRegistry,
    diagnose,
    parse,
} from '../../src/index.js'
import { Evaluator, Record } from '../../src/matcher/index.js'
import { DIALECTS, bindCase, firstExpression, loadCases } from './helpers.js'

const bound = (text, value) => bindParams(parse(text).root, { x: value })
const schema = new ColumnSchema({
    a: new Column('a', Type.String),
    c: new Column('c', Type.String),
    j: new Column('j', Type.JSON),
    t: new Column('t', Type.Array),
    'p.q': new Column('p.q', Type.String),
})

/** The parts of a tree that must be the same. */
const shape = (node) => {
    if (!node) return null
    const { negated, expression: expr } = node
    if (expr) return [negated, expr.key.raw, expr.operator, expr.value, expr.valueType, expr.values ?? null]
    return [negated, node.boolOperator, shape(node.left), shape(node.right)]
}

describe('Unset and ColumnRef', () => {
    it.each(loadCases('unset_tree'))('removes the condition: $name', ({ input, expected_query: expected }) => {
        const root = bound(input, Unset)
        if (expected !== null) {
            expect(shape(root)).toEqual(shape(parse(expected).root))
            return
        }
        expect([root.negated, root.boolOperator, root.right]).toEqual([false, 'and', null])
        expect(root.left.negated).toBe(false)
        expect(root.left.expression.value).toBe(true)
        expect(root.left.expression.valueType).toBe('constant')
    })

    it('Unset after a failed bind', () => {
        const root = parse('a = $x or b = $y').root
        expect(() => bindParams(root, { x: Unset })).toThrow('unbound parameter')
        bindParams(root, { x: Unset, y: 1 })
        expect(shape(root)).toEqual(shape(parse('b = 1').root))
    })

    it('Unset in a shared group', () => {
        const group = parse('a = 1 and not (b = $x and c = 1)').root.right
        const root = parse('a = 1 or b = 1').root
        root.left = root.right = group
        bindParams(root, { x: Unset })
        expect(shape(root)).toEqual(shape(parse('not c = 1 or not c = 1').root))
        expect(new Evaluator().evaluate(group, new Record({ c: 1 }))).toBe(false)
    })

    it.each([[Unset], [new ColumnRef('b')]])('a marker in a list for a modifier', (marker) => {
        const modifiers = defaultModifierRegistry()
        modifiers.register(new Modifier('csv', false, (v) => v.map(String).join(',')))
        const root = parse("a = '${x:csv}'").root
        expect(() => bindParams(root, { x: [1, marker] }, { interpolate: true, modifiers })).toThrow(
            'is not allowed here: $x',
        )
    })

    it('Unset in a tree that is one leaf', () => {
        const leaf = parse('not a = $x').root.left
        expect(bindParams(leaf, { x: Unset })).toBe(leaf)
        expect(leaf.negated).toBe(false)
        expect(leaf.expression.value).toBe(true)
    })

    it.each([...loadCases('column_ref'), ...loadCases('unset')])('$name', (testCase) => {
        const expr = bindCase(testCase, { interpolate: testCase.interpolate })
        if (expr === null) return
        if ('expected_values' in testCase) {
            expect(expr.values).toEqual(testCase.expected_values)
            expect(expr.valuesTypes).toEqual(testCase.expected_values_types)
            return
        }
        expect(expr.value).toBe(testCase.expected_value)
        expect(expr.valueType).toBe(testCase.expected_value_type)
        expect(expr.values ?? null).toBeNull()
        expect(expr.valuesTypes ?? null).toBeNull()
    })

    it.each(DIALECTS)('SQL: $name', ({ name, where }) => {
        const yes = name === 'clickhouse' ? '1' : 'TRUE'
        const code = { clickhouse: 'code', postgresql: '"code"', starrocks: '`code`' }[name]
        expect(where(bound('host = $x and code = 1', Unset))).toBe(`${code} = 1`)
        expect(where(bound('host != $x', Unset))).toBe(yes)
        expect(where(bound('not host = $x', Unset))).toBe(yes)
        expect(where(bound('code = 1 and (host in $x or code = 2 or code = 3)', Unset))).toBe(
            `${code} = 1 AND (${code} = 2 OR ${code} = 3)`,
        )
        // The database does not read the key, so it can be unknown.
        expect(where(bound('zzz = $x', Unset))).toBe(yes)
        const ref = new ColumnRef('tags')
        expect(where(bound('host = $x', ref))).toBe(where(parse('host = tags').root))
        expect(where(bound("host in [$x, 'v']", ref))).toBe(where(parse("host in [tags, 'v']").root))
        expect(() => where(bound('host = $x', new ColumnRef('zzz')))).toThrow('unknown column: zzz')
        // A list of columns is correct for a column of any type.
        expect(where(bound('code in $x', [new ColumnRef('code')]))).toBe(`${code} IN (${code})`)
        // Only a parameter can give a pattern that is one backslash.
        const pattern = String.raw`'\\\\'`
        expect(where(bound('host like $x', '\\'))).toBe(
            `${code.replace('code', 'host')} LIKE ${name === 'postgresql' ? 'E' : ''}${pattern}`,
        )
    })

    it.each([
        ['a = $x and b = 1', 1, true],
        ['a = $x and b = 1', 2, false],
        ['a != $x', 1, true],
        ['a != $x or b = 1', 1, true],
        ['a != $x or b = 1', 2, false],
    ])('matcher: %s, b is %s', (query, b, expected) => {
        expect(new Evaluator().evaluate(bound(query, Unset), new Record({ a: 'v', b }))).toBe(expected)
    })

    it.each([
        ['a = zzz', 'zzz'],
        ["a in ['v', zzz]", 'zzz'],
        ['a = c.d', 'c.d'],
        ['a = c|upper', 'c|upper'],
    ])('matcher with a schema: %s has an unknown column', (query, name) => {
        const record = new Record({ a: 'v', [name]: 'v' })
        expect(() => new Evaluator({ columns: schema }).evaluate(parse(query).root, record)).toThrow(
            `unknown column: ${name}`,
        )
    })

    it('matcher: known names', () => {
        const matches = (query, record, columns = schema) =>
            new Evaluator({ columns, regexEngine: 'native' }).evaluate(parse(query).root, new Record(record))
        expect(matches('a = c', { a: 'v', c: 'v' })).toBe(true)
        expect(matches('a = j.k', { a: 'v', j: { k: 'v' } })).toBe(true)
        expect(matches('a', { a: 'v' })).toBe(true)
        expect(matches('a = t.0', { a: 'v', t: ['v'] })).toBe(true)
        expect(matches('a in [t.0]', { a: 'v', t: ['v'] })).toBe(true)
        expect(matches('a = p.q', { a: 'v', p: { q: 'v' } })).toBe(true)
        // With a schema, a field that the record does not have is null.
        for (const query of ['a = c', 'a in [c]', 'a like c', 'a ~ c', 'a has c', 'a != c']) {
            expect(matches(query, { a: 'c' }), query).toBe(false)
        }
        // With no schema, a name that the record does not have is a string.
        expect(matches('a = zzz', { a: 'zzz' }, null)).toBe(true)
        const evaluator = new Evaluator()
        const root = bound('a = $x', new ColumnRef('c'))
        expect(evaluator.evaluate(root, new Record({ a: 'v', c: 'v' }))).toBe(true)
        expect(evaluator.evaluate(root, new Record({ a: 'v', c: 'w' }))).toBe(false)
    })

    it('diagnose skips a constant', () => {
        const root = parse('zzz = $x').root
        expect(diagnose(root, schema)).not.toEqual([])
        bindParams(root, { x: Unset })
        expect(diagnose(root, schema)).toEqual([])
    })

    it('prints a constant', () => {
        expect(String(firstExpression(bound('a = $x', Unset)))).toBe('true')
        expect(String(firstExpression(bound('a not in $x', Unset)))).toBe('true')
    })
})
