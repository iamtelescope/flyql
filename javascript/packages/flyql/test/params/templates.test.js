import { describe, it, expect } from 'vitest'
import { Modifier, ModifierRegistry, bindParams, defaultModifierRegistry, parse } from '../../src/index.js'
import { Evaluator, Record } from '../../src/matcher/index.js'
import { scanTemplate } from '../../src/template.js'
import { bindCase, firstExpression, loadCases } from './helpers.js'

const escapeRegex = (text) => text.replace(/[\\.+*?()[\]{}|^$]/g, '\\$&')
const MODIFIERS = {
    test_upper: new Modifier('test_upper', false, (value) => value.toUpperCase()),
    test_regex_list: new Modifier('test_regex_list', true, (value) => `(${value.map(escapeRegex).join('|')})`),
    test_not_a_string: new Modifier('test_not_a_string', false, () => 1),
}

describe('templates', () => {
    it.each(loadCases('templates'))('$name', (testCase) => {
        const modifiers = defaultModifierRegistry()
        for (const name of testCase.modifiers || []) modifiers.register(MODIFIERS[name])
        const expr = bindCase(testCase, {
            interpolate: testCase.interpolate,
            allowUnused: testCase.allow_unused,
            modifiers,
        })
        if (expr === null) return
        if ('expected_value' in testCase) expect(expr.value).toBe(testCase.expected_value)
        if ('expected_values' in testCase) expect(expr.values).toEqual(testCase.expected_values)
        if ('expected_arguments' in testCase) {
            expect(expr.key.transformers[0].arguments).toEqual(testCase.expected_arguments)
        }
    })

    it('splits a string into parts', () => {
        expect(scanTemplate('')).toEqual([])
        expect(scanTemplate('a$$b')).toEqual([{ text: 'a$b' }])
        expect(scanTemplate('a${b:raw}c$d')).toEqual([
            { text: 'a' },
            { name: 'b', modifier: 'raw', start: 1, end: 9 },
            { text: 'c' },
            { error: 'bare $d in string: write ${d} or $$d' },
        ])
    })

    it('has a registry of modifiers', () => {
        const registry = defaultModifierRegistry()
        expect(registry.names()).toEqual(['raw'])
        expect(() => registry.register(new Modifier('raw', true, String))).toThrow('already registered')
        expect(() => registry.register(new Modifier('a-b', true, String))).toThrow('invalid modifier name')
        // The host can remove the built-in modifier.
        expect(() =>
            bindParams(
                parse("a = '${v:raw}'").root,
                { v: 'x' },
                { interpolate: true, modifiers: new ModifierRegistry() },
            ),
        ).toThrow('unknown template modifier: raw')
        expect(() => bindParams(parse("a = '${v:constructor}'").root, { v: 'x' }, { interpolate: true })).toThrow(
            'unknown template modifier: constructor',
        )
    })

    describe.each(['=', 'like', 'ilike', '~'])('%s', (operator) => {
        it.each(['a.b', '50%_', 'a\\b', 'a\\', '(x|y)$', '[^]', 'a\nb'])('finds %j only as text', (value) => {
            const root = parse(`a ${operator} '${operator === '~' ? '^${v}$' : '${v}'}'`).root
            bindParams(root, { v: value }, { interpolate: true })
            const matches = (a) => new Evaluator({ regexEngine: 'native' }).evaluate(root, new Record({ a }))
            expect(matches(value)).toBe(true)
            expect(matches(value + 'x')).toBe(false)
            expect(matches('aXb')).toBe(false)
        })
    })

    it('reads a host-built argument as a quoted string', () => {
        const root = parse("a|f('${v}') = 1").root
        const [t] = firstExpression(root).key.transformers
        t.quotedArguments = null
        bindParams(root, { v: 'x' }, { interpolate: true })
        expect(t.arguments).toEqual(['x'])
    })
})
