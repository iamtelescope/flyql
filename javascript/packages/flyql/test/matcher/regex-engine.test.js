// The regex engine of the `~` and `!~` operators. There is no default engine:
// the built-in RegExp backtracks, so the host must select an engine.

import { describe, it, expect } from 'vitest'
import { RE2JS } from 're2js'
import { match, Evaluator, Record } from '../../src/matcher/index.js'
import { parse, FlyqlError } from '../../src/index.js'
import { ERR_REGEX_ENGINE_MISSING, MATCHER_MESSAGES } from '../../src/errors_generated.js'

const ATTACK_QUERY = 'message ~ "^(a+)+$"'
const ATTACK_RECORD = { message: 'a'.repeat(40) + '!' }

describe('regex engine: no engine set', () => {
    it('throws for ~ with the registry message and the two choices', () => {
        let error = null
        try {
            match("message ~ 'hello'", { message: 'hello' })
        } catch (e) {
            error = e
        }
        expect(error).toBeInstanceOf(FlyqlError)
        expect(error.message).toContain(MATCHER_MESSAGES[ERR_REGEX_ENGINE_MISSING])
        expect(error.message).toContain('RE2JS')
        expect(error.message).toContain("'native'")
    })

    it('throws for !~', () => {
        expect(() => match("message !~ 'hello'", { message: 'hello' })).toThrow(
            MATCHER_MESSAGES[ERR_REGEX_ENGINE_MISSING],
        )
    })

    it('does not run the attack pattern', () => {
        const start = Date.now()
        expect(() => match(ATTACK_QUERY, ATTACK_RECORD)).toThrow(MATCHER_MESSAGES[ERR_REGEX_ENGINE_MISSING])
        expect(Date.now() - start).toBeLessThan(1000)
    })

    it('throws from an Evaluator made with the options object and with the registry form', () => {
        const ast = parse("message ~ 'x'").root
        const record = new Record({ message: 'x' })
        expect(() => new Evaluator({}).evaluate(ast, record)).toThrow(MATCHER_MESSAGES[ERR_REGEX_ENGINE_MISSING])
        expect(() => new Evaluator(null, {}).evaluate(ast, record)).toThrow(MATCHER_MESSAGES[ERR_REGEX_ENGINE_MISSING])
        expect(() => new Evaluator().evaluate(ast, record)).toThrow(MATCHER_MESSAGES[ERR_REGEX_ENGINE_MISSING])
    })

    it('keeps all other operators without an engine', () => {
        const data = { message: 'hello world', count: 5, tags: ['a', 'b'] }
        expect(match("message = 'hello world'", data)).toBe(true)
        expect(match("message like 'hello%'", data)).toBe(true)
        expect(match("message ilike 'HELLO%'", data)).toBe(true)
        expect(match("message not like 'bye%'", data)).toBe(true)
        expect(match("message has 'world'", data)).toBe(true)
        expect(match('count > 1 and count in [5, 6]', data)).toBe(true)
        expect(match("tags has 'a'", data)).toBe(true)
        expect(match('message', data)).toBe(true)
    })
})

describe('regex engine: RE2JS', () => {
    const options = { regexEngine: RE2JS }

    it('matches in all of the text, like RegExp.test', () => {
        expect(match("message ~ 'wor'", { message: 'hello world' }, null, options)).toBe(true)
        expect(match("message ~ '^wor'", { message: 'hello world' }, null, options)).toBe(false)
        expect(match("message !~ 'xyz'", { message: 'hello world' }, null, options)).toBe(true)
    })

    it('stops the attack pattern in linear time', () => {
        const start = Date.now()
        expect(match(ATTACK_QUERY, ATTACK_RECORD, null, options)).toBe(false)
        expect(match('message ~ "(a|aa)+$"', { message: 'a'.repeat(100000) + '!' }, null, options)).toBe(false)
        expect(Date.now() - start).toBeLessThan(2000)
    })

    it('reads the inline flags', () => {
        expect(match("message ~ '(?i)HELLO'", { message: 'hello' }, null, options)).toBe(true)
        expect(match("message ~ '(?m)^world'", { message: 'hello\nworld' }, null, options)).toBe(true)
        expect(match("message ~ '(?s)hello.world'", { message: 'hello\nworld' }, null, options)).toBe(true)
        expect(match("message ~ 'hello.world'", { message: 'hello\nworld' }, null, options)).toBe(false)
        expect(match("message ~ '(?ims)^HELLO.WORLD$'", { message: 'x\nhello\nworld' }, null, options)).toBe(true)
        expect(match("message ~ '(?iu)привет'", { message: 'ПРИВЕТ' }, null, options)).toBe(true)
    })

    it('matches non-ASCII text', () => {
        expect(match("message ~ 'при.ет'", { message: 'ну привет' }, null, options)).toBe(true)
        expect(match("message ~ '😀+$'", { message: 'ok 😀😀' }, null, options)).toBe(true)
    })

    it.each([
        ['a backreference', "message ~ '(a)\\1'"],
        ['a lookahead', "message ~ 'a(?=b)'"],
        ['a negative lookahead', "message ~ 'a(?!b)'"],
        ['a lookbehind', "message ~ '(?<=a)b'"],
        ['a broken pattern', "message ~ '('"],
    ])('rejects %s with an invalid regex error', (_name, query) => {
        expect(() => match(query, { message: 'ab' }, null, options)).toThrow(/invalid regex given/)
    })

    it('compiles each pattern one time for each Evaluator', () => {
        let compiled = 0
        const counting = {
            compile(pattern) {
                compiled++
                return RE2JS.compile(pattern)
            },
        }
        const evaluator = new Evaluator({ regexEngine: counting })
        const ast = parse("message ~ 'hel+o'").root
        for (let i = 0; i < 5; i++) {
            expect(evaluator.evaluate(ast, new Record({ message: 'hello' }))).toBe(true)
        }
        expect(compiled).toBe(1)
    })

    it('works with the registry form of the Evaluator constructor', () => {
        const evaluator = new Evaluator(null, { regexEngine: RE2JS })
        expect(evaluator.evaluate(parse("message ~ 'x'").root, new Record({ message: 'x' }))).toBe(true)
    })
})

describe("regex engine: 'native' opt-out", () => {
    const options = { regexEngine: 'native' }

    it('uses RegExp, with the inline flags', () => {
        expect(match("message ~ 'wor'", { message: 'hello world' }, null, options)).toBe(true)
        expect(match("message ~ '(?i)HELLO'", { message: 'hello' }, null, options)).toBe(true)
        expect(match("message ~ '(?s)hello.world'", { message: 'hello\nworld' }, null, options)).toBe(true)
        expect(match("message !~ 'xyz'", { message: 'hello' }, null, options)).toBe(true)
    })

    it('keeps the RegExp-only syntax that RE2 rejects', () => {
        expect(match("message ~ 'a(?=b)'", { message: 'ab' }, null, options)).toBe(true)
        expect(match("message ~ '(a)\\1'", { message: 'aa' }, null, options)).toBe(true)
    })

    it('reports a broken pattern', () => {
        expect(() => match("message ~ '('", { message: 'x' }, null, options)).toThrow(/invalid regex given/)
    })
})

describe('regex engine: factory function', () => {
    it('gets the pattern without the flag group, and the flags as a string', () => {
        const calls = []
        const factory = (pattern, flags) => {
            calls.push([pattern, flags])
            return new RegExp(pattern, flags)
        }
        expect(match("message ~ '(?im)^HELLO'", { message: 'x\nhello' }, null, { regexEngine: factory })).toBe(true)
        expect(match("message ~ 'plain'", { message: 'plain' }, null, { regexEngine: factory })).toBe(true)
        expect(calls).toEqual([
            ['^HELLO', 'im'],
            ['plain', ''],
        ])
    })

    it('can wrap an RE2 implementation that has the RegExp constructor form', () => {
        // The shape of the `re2` (node-re2) package: `new RE2(pattern, flags)`.
        class FakeRE2 {
            constructor(pattern, flags) {
                this.inner = RE2JS.compile(flags ? `(?${flags})${pattern}` : pattern)
            }

            test(text) {
                return this.inner.test(text)
            }
        }
        const options = { regexEngine: (pattern, flags) => new FakeRE2(pattern, flags) }
        expect(match("message ~ '(?i)HELLO'", { message: 'hello' }, null, options)).toBe(true)
    })

    it('rejects a factory result without test()', () => {
        expect(() => match("message ~ 'x'", { message: 'x' }, null, { regexEngine: () => ({}) })).toThrow(
            /no test\(\) function/,
        )
    })

    it('reports an error from the factory as an invalid regex', () => {
        const factory = () => {
            throw new Error('boom')
        }
        expect(() => match("message ~ 'x'", { message: 'x' }, null, { regexEngine: factory })).toThrow(
            /invalid regex given: x -> boom/,
        )
    })
})

describe('regex engine: invalid option', () => {
    it.each([['re2'], [42], [true], [{}], [{ compile: 'no' }]])('rejects %j when the Evaluator is made', (value) => {
        expect(() => new Evaluator({ regexEngine: value })).toThrow(/invalid regexEngine option/)
    })

    it('treats null and undefined as "no engine"', () => {
        expect(() => new Evaluator({ regexEngine: null })).not.toThrow()
        expect(() => new Evaluator({ regexEngine: undefined })).not.toThrow()
    })
})
