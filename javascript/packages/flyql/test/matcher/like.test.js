import { describe, it, expect } from 'vitest'
import { Evaluator } from '../../src/matcher/evaluator.js'
import { Record } from '../../src/matcher/record.js'
import { Operator } from '../../src/core/constants.js'
import { match, compileLike, matchLike, DEFAULT_MAX_LIKE_STEPS } from '../../src/matcher/index.js'
import { FlyqlError } from '../../src/core/exceptions.js'

function evalLike(operator, pattern, value, options = {}) {
    const evaluator = new Evaluator(options)
    const expr = {
        key: { segments: ['message'], raw: 'message', transformers: [] },
        operator,
        value: pattern,
    }
    return evaluator.evalExpression(expr, new Record({ message: value }))
}

// A RegExp translation of LIKE. It is the reference for the behavior of the
// matcher: the `s` flag makes the wildcards match a line break, and a
// backslash escapes only `%` and `_`.
const REGEX_META = new Set('.[]{}()*+?^$|\\'.split(''))

function referenceLike(pattern, value, ignoreCase) {
    let source = '^'
    const chars = pattern.split('')
    for (let i = 0; i < chars.length; i++) {
        let ch = chars[i]
        if (ch === '\\' && (chars[i + 1] === '%' || chars[i + 1] === '_')) {
            i++
            ch = chars[i]
        } else if (ch === '%') {
            source += '.*'
            continue
        } else if (ch === '_') {
            source += '.'
            continue
        }
        source += REGEX_META.has(ch) ? '\\' + ch : ch
    }
    source += '$'
    return new RegExp(source, ignoreCase ? 'is' : 's').test(value)
}

// Deterministic pseudo-random generator (mulberry32).
function makeRandom(seed) {
    let state = seed
    return () => {
        state = (state + 0x6d2b79f5) | 0
        let t = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

function randomString(random, alphabet, maxLength) {
    const length = Math.floor(random() * (maxLength + 1))
    let out = ''
    for (let i = 0; i < length; i++) {
        out += alphabet[Math.floor(random() * alphabet.length)]
    }
    return out
}

describe('LIKE matcher', () => {
    it('does not backtrack on a pattern with many wildcards', () => {
        const pattern = '%a'.repeat(25) + '%b'
        const start = Date.now()
        expect(evalLike(Operator.LIKE, pattern, 'a'.repeat(40) + '!')).toBe(false)
        expect(evalLike(Operator.LIKE, pattern, 'a'.repeat(40) + 'b')).toBe(true)
        expect(evalLike(Operator.ILIKE, pattern, 'A'.repeat(40) + '!')).toBe(false)
        expect(evalLike(Operator.NOT_LIKE, pattern, 'a'.repeat(40) + '!')).toBe(true)
        expect(evalLike(Operator.NOT_ILIKE, pattern, 'A'.repeat(40) + '!')).toBe(true)
        // The RegExp translation did not complete this input in 3 seconds.
        expect(Date.now() - start).toBeLessThan(1000)
    })

    it('does linear work for a pattern with many `%`', () => {
        const pattern = '%a'.repeat(500) + '%b'
        const start = Date.now()
        expect(evalLike(Operator.LIKE, pattern, 'a'.repeat(20000) + '!')).toBe(false)
        expect(evalLike(Operator.LIKE, pattern, 'a'.repeat(20000) + 'b')).toBe(true)
        expect(Date.now() - start).toBeLessThan(1000)
    })

    it('matches a 100 KB pattern against a 100 KB value quickly', () => {
        const size = 100_000
        const a = 'a'.repeat(size)
        const cases = [
            // [pattern, value, LIKE result]
            ['%a'.repeat(size / 2) + '%b', a + '!', false],
            ['%a'.repeat(size / 2) + '%b', a + 'b', true],
            ['%a'.repeat(size / 2) + '%', a, true],
            ['%' + a + 'b%', a, false],
            ['%' + a + '%', 'b' + a + 'b', true],
            [a + 'b', a + 'c', false],
            [a, a, true],
            ['_'.repeat(size), a, true],
            ['_'.repeat(size), a + 'a', false],
            ['%' + '_'.repeat(size) + '%', a, true],
            ['%' + '_'.repeat(size) + '%', a.slice(1), false],
            ['%_'.repeat(size / 2) + '%', a, true],
            ['a_'.repeat(size / 2), a, true],
            ['a_'.repeat(size / 2), a.slice(2) + 'ba', false],
            ['%ab'.repeat(size / 4) + '%', 'ab'.repeat(size / 2), true],
            ['%ab'.repeat(size / 2) + 'c%', 'ab'.repeat(size / 2), false],
        ]
        const start = Date.now()
        for (const [pattern, value, expected] of cases) {
            expect(evalLike(Operator.LIKE, pattern, value)).toBe(expected)
            expect(evalLike(Operator.ILIKE, pattern.toUpperCase(), value)).toBe(expected)
            expect(evalLike(Operator.ILIKE, pattern + 'É', value + 'é')).toBe(expected)
        }
        // 48 comparisons. A quadratic algorithm needs minutes for each one.
        expect(Date.now() - start).toBeLessThan(3000)
    })

    it('does linear work when the value has many line terminators', () => {
        const value = 'a\n'.repeat(50_000)
        const start = Date.now()
        expect(evalLike(Operator.LIKE, '%a%a%', value)).toBe(true)
        expect(evalLike(Operator.LIKE, '%a%a%b', value)).toBe(false)
        expect(evalLike(Operator.LIKE, 'a\n'.repeat(50_000), value)).toBe(true)
        expect(evalLike(Operator.LIKE, '%' + 'a\n'.repeat(49_999) + '%', value)).toBe(true)
        expect(evalLike(Operator.LIKE, 'a%' + '\na'.repeat(49_999) + '\n', value)).toBe(true)
        expect(evalLike(Operator.LIKE, 'a_'.repeat(50_000), value)).toBe(true)
        expect(Date.now() - start).toBeLessThan(1000)
    })

    it('finds a long literal part of a mixed segment in one pass', () => {
        // The segment fails at its first character at each position, and its
        // long literal part occurs at each position of the value. A search
        // that looks for the literal part again from each position is
        // quadratic, and the work limit does not count that search.
        const start = Date.now()
        for (const operator of [Operator.LIKE, Operator.ILIKE]) {
            const pattern = '%b_' + 'a'.repeat(250_000) + '%'
            expect(evalLike(operator, pattern, 'a'.repeat(500_000))).toBe(false)
            expect(evalLike(operator, pattern, 'a'.repeat(200_000) + 'bx' + 'a'.repeat(300_000))).toBe(true)
        }
        expect(evalLike(Operator.NOT_LIKE, '%b_' + 'a'.repeat(250_000) + '%', 'a'.repeat(500_000))).toBe(true)
        expect(Date.now() - start).toBeLessThan(1500)
    })

    it('bounds the time of each shape of long repetitive pattern', () => {
        // Each case completes quickly or stops at the work limit. No case
        // can do work that the limit does not count.
        const n = 400_000
        const half = n / 2
        const a = 'a'.repeat(n)
        const ab = 'ab'.repeat(half)
        const patterns = [
            '%b_' + 'a'.repeat(half) + '%',
            '%' + 'a'.repeat(half) + '_b%',
            '%' + 'a'.repeat(half / 2) + '_' + 'a'.repeat(half / 2) + 'b%',
            '%b' + 'a'.repeat(half / 2) + '_' + 'a'.repeat(half / 2) + '%',
            '%' + 'a'.repeat(half) + 'b%',
            '%b' + 'a'.repeat(half) + '%',
            '%' + 'ab'.repeat(half / 2) + 'c%',
            '%' + 'ab'.repeat(half / 2) + '_c%',
            '%c_' + 'ab'.repeat(half / 2) + '%',
            '%' + 'a_'.repeat(half / 2) + 'b%',
            '%' + 'a'.repeat(half) + '%' + 'a'.repeat(half) + 'b%',
            '%' + ('a'.repeat(1000) + '_b%').repeat(100),
            '%' + ('b_' + 'a'.repeat(1000) + '%').repeat(100),
            '%' + 'a'.repeat(17) + '_b%',
            '%b_' + 'a'.repeat(16) + '%',
            'a'.repeat(half) + '_%b',
            '%_' + 'a'.repeat(half) + 'b',
        ]
        let slowest = 0
        for (const pattern of patterns) {
            for (const value of [a, ab, a + 'b', 'b' + a]) {
                const start = Date.now()
                try {
                    evalLike(Operator.LIKE, pattern, value)
                } catch (err) {
                    expect(err.message).toContain('exceeded the work limit')
                }
                slowest = Math.max(slowest, Date.now() - start)
            }
        }
        // A quadratic search needs more than a second for one of these cases.
        expect(slowest).toBeLessThan(400)
    })

    describe('work limit', () => {
        // A segment that mixes literal text and `_` between two `%`. The
        // matcher finds its longest literal part (the second run of `a`) at
        // each position of the value. The other part, the first run of `a`
        // and the `b`, then fails at its last character each time.
        const hardPattern = (size) => '%' + 'a'.repeat(size) + 'b_' + 'a'.repeat(size + 2) + '%'
        const hardValue = (size) => 'a'.repeat(size)

        it('stops a comparison that needs too much work', () => {
            const start = Date.now()
            let error = null
            try {
                evalLike(Operator.LIKE, hardPattern(50_000), hardValue(300_000))
            } catch (err) {
                error = err
            }
            expect(error).toBeInstanceOf(FlyqlError)
            expect(error.message).toContain('LIKE matching exceeded the work limit')
            expect(error.message).toContain('maxLikeSteps')
            expect(error.message).toContain(String(DEFAULT_MAX_LIKE_STEPS))
            expect(Date.now() - start).toBeLessThan(2000)
        })

        it('applies to ILIKE, NOT LIKE and NOT ILIKE', () => {
            for (const operator of [Operator.ILIKE, Operator.NOT_LIKE, Operator.NOT_ILIKE]) {
                expect(() => evalLike(operator, hardPattern(50_000), hardValue(300_000))).toThrow(
                    /exceeded the work limit/,
                )
            }
        })

        it('has a default of 10 million steps', () => {
            expect(DEFAULT_MAX_LIKE_STEPS).toBe(10_000_000)
            // About 4 million steps: below the default.
            expect(evalLike(Operator.LIKE, hardPattern(2_000), hardValue(6_000))).toBe(false)
        })

        it('uses the maxLikeSteps option', () => {
            const pattern = hardPattern(100)
            const value = hardValue(1_000)
            expect(() => evalLike(Operator.LIKE, pattern, value, { maxLikeSteps: 1_000 })).toThrow(
                /more than 1000 steps/,
            )
            expect(evalLike(Operator.LIKE, pattern, value, { maxLikeSteps: 1_000_000 })).toBe(false)
            // The legacy constructor form (registry, options) reads the option too.
            const evaluator = new Evaluator(null, { maxLikeSteps: 1_000 })
            const expr = {
                key: { segments: ['message'], raw: 'message', transformers: [] },
                operator: Operator.LIKE,
                value: pattern,
            }
            expect(() => evaluator.evalExpression(expr, new Record({ message: value }))).toThrow(
                /exceeded the work limit/,
            )
        })

        it('has no limit when maxLikeSteps is zero, negative or Infinity', () => {
            const pattern = hardPattern(3_000)
            const value = hardValue(12_000)
            // About 18 million steps: above the default.
            expect(() => evalLike(Operator.LIKE, pattern, value)).toThrow(/exceeded the work limit/)
            for (const maxLikeSteps of [0, -1, Infinity]) {
                expect(evalLike(Operator.LIKE, pattern, value, { maxLikeSteps })).toBe(false)
            }
        })

        it('does not count a search that finds the segment', () => {
            // The segment matches at the first position that the search tries.
            const value = 'a'.repeat(50_000) + 'bx' + 'a'.repeat(50_002)
            expect(evalLike(Operator.LIKE, hardPattern(50_000), value, { maxLikeSteps: 10 })).toBe(true)
            // Each position before the last one fails after 2 comparisons.
            const long = 'a'.repeat(100_000) + 'ab'
            expect(evalLike(Operator.LIKE, '%a_b%', long, { maxLikeSteps: 1_000_000 })).toBe(true)
            expect(() => evalLike(Operator.LIKE, '%a_b%', long, { maxLikeSteps: 100_000 })).toThrow(
                /exceeded the work limit/,
            )
        })

        it('never limits a pattern without a mixed segment between two `%`', () => {
            const size = 100_000
            const a = 'a'.repeat(size)
            const options = { maxLikeSteps: 1 }
            expect(evalLike(Operator.LIKE, '%a'.repeat(size / 2) + '%b', a, options)).toBe(false)
            expect(evalLike(Operator.LIKE, 'a_'.repeat(size / 2), a, options)).toBe(true)
            expect(evalLike(Operator.LIKE, 'a_%_a', a, options)).toBe(true)
            expect(evalLike(Operator.LIKE, '%' + '_'.repeat(size) + '%', a, options)).toBe(true)
        })

        it('rejects a maxLikeSteps option that is not a number', () => {
            for (const maxLikeSteps of ['10', NaN, {}, true]) {
                expect(() => new Evaluator({ maxLikeSteps })).toThrow(/invalid maxLikeSteps option/)
            }
            expect(() => new Evaluator({ maxLikeSteps: null })).not.toThrow()
            expect(() => new Evaluator({ maxLikeSteps: undefined })).not.toThrow()
        })

        it('is an option of match()', () => {
            const query = `message like '${hardPattern(100)}'`
            const data = { message: hardValue(1_000) }
            expect(match(query, data)).toBe(false)
            expect(() => match(query, data, null, { maxLikeSteps: 1_000 })).toThrow(/exceeded the work limit/)
            expect(match(query, data, null, { maxLikeSteps: 0 })).toBe(false)
        })
    })

    it('matches the wildcards and the escapes', () => {
        expect(evalLike(Operator.LIKE, '', '')).toBe(true)
        expect(evalLike(Operator.LIKE, '', 'a')).toBe(false)
        expect(evalLike(Operator.LIKE, '%', '')).toBe(true)
        expect(evalLike(Operator.LIKE, '%%', 'abc')).toBe(true)
        expect(evalLike(Operator.LIKE, '_', '')).toBe(false)
        expect(evalLike(Operator.LIKE, 'a_c', 'abc')).toBe(true)
        expect(evalLike(Operator.LIKE, 'a_c', 'ac')).toBe(false)
        expect(evalLike(Operator.LIKE, 'a%c', 'ac')).toBe(true)
        expect(evalLike(Operator.LIKE, 'a%c', 'abbbc')).toBe(true)
        expect(evalLike(Operator.LIKE, 'a%c', 'abbbcd')).toBe(false)
        expect(evalLike(Operator.LIKE, '%b%', 'abc')).toBe(true)
        expect(evalLike(Operator.LIKE, '100\\%', '100%')).toBe(true)
        expect(evalLike(Operator.LIKE, '100\\%', '1000')).toBe(false)
        expect(evalLike(Operator.LIKE, 'a\\_c', 'a_c')).toBe(true)
        expect(evalLike(Operator.LIKE, 'a\\_c', 'abc')).toBe(false)
        expect(evalLike(Operator.LIKE, 'a\\', 'a\\')).toBe(true)
        // A backslash before a character that is not `%` or `_` is a literal.
        expect(evalLike(Operator.LIKE, 'a\\b', 'a\\b')).toBe(true)
        expect(evalLike(Operator.LIKE, 'a\\b', 'ab')).toBe(false)
        expect(evalLike(Operator.LIKE, 'a\\\\%', 'a\\%')).toBe(true)
        expect(evalLike(Operator.LIKE, 'a\\\\%', 'a\\bc')).toBe(false)
        expect(evalLike(Operator.LIKE, 'a.c', 'abc')).toBe(false)
        expect(evalLike(Operator.LIKE, '(a+)+$', '(a+)+$')).toBe(true)
    })

    it('ignores case for ILIKE only', () => {
        expect(evalLike(Operator.LIKE, 'abc%', 'ABCdef')).toBe(false)
        expect(evalLike(Operator.ILIKE, 'abc%', 'ABCdef')).toBe(true)
        expect(evalLike(Operator.ILIKE, 'ÉCOLE', 'école')).toBe(true)
        expect(evalLike(Operator.NOT_ILIKE, 'abc%', 'ABCdef')).toBe(false)
    })

    it('returns false for NOT LIKE on a null value', () => {
        expect(evalLike(Operator.NOT_LIKE, 'a%', null)).toBe(false)
        expect(evalLike(Operator.NOT_ILIKE, 'a%', null)).toBe(false)
    })

    it('lets a wildcard match a line terminator, as in SQL', () => {
        expect(evalLike(Operator.LIKE, '%', 'a\nb')).toBe(true)
        expect(evalLike(Operator.LIKE, 'a%b', 'a\nb')).toBe(true)
        expect(evalLike(Operator.LIKE, 'a_b', 'a\nb')).toBe(true)
        expect(evalLike(Operator.LIKE, 'a_b', 'a\u2028b')).toBe(true)
        expect(evalLike(Operator.LIKE, 'a_b', 'a\r\nb')).toBe(false)
        expect(evalLike(Operator.LIKE, 'a\nb', 'a\nb')).toBe(true)
        expect(evalLike(Operator.LIKE, '%\n%', 'a\nb\nc')).toBe(true)
        expect(evalLike(Operator.LIKE, '%a\n_%', 'a\na\nb')).toBe(true)
        expect(evalLike(Operator.LIKE, '%\n%\n%', 'a\nb\rc\nd')).toBe(true)
        expect(evalLike(Operator.ILIKE, '%LINE%', 'two\nlines')).toBe(true)
        expect(evalLike(Operator.NOT_LIKE, '%line%', 'two\nlines')).toBe(false)
        expect(evalLike(Operator.LIKE, '%x%', 'two\nlines')).toBe(false)
    })

    it('exports compileLike and matchLike from flyql/matcher', () => {
        const contains = compileLike('%line%', true)
        expect(matchLike(contains, 'two\nLINES')).toBe(true)
        expect(matchLike(contains, 'other')).toBe(false)
        // A pattern that a FlyQL string cannot hold: it ends with a backslash.
        expect(matchLike(compileLike('trail\\'), 'trail\\')).toBe(true)
        expect(matchLike(compileLike('100\\%'), '100%')).toBe(true)
        expect(matchLike(compileLike('100\\%'), '1000')).toBe(false)
        const hard = compileLike('%' + 'a'.repeat(100) + 'b_' + 'a'.repeat(102) + '%')
        expect(() => matchLike(hard, 'a'.repeat(1_000), 1_000)).toThrow(/exceeded the work limit/)
        expect(matchLike(hard, 'a'.repeat(1_000), 0)).toBe(false)
    })

    it('gives the same results as the RegExp translation for values with many matches', () => {
        // A small alphabet gives many partial matches, so the search for a
        // segment must try more than one position.
        const random = makeRandom(5150)
        const patternAlphabet = ['a', 'a', 'b', '%', '%', '_', '\n', 'A']
        const valueAlphabet = ['a', 'a', 'a', 'b', 'b', '\n', 'A']
        for (let i = 0; i < 60000; i++) {
            const pattern = randomString(random, patternAlphabet, 9)
            const value = randomString(random, valueAlphabet, 14)
            for (const ignoreCase of [false, true]) {
                const operator = ignoreCase ? Operator.ILIKE : Operator.LIKE
                const actual = evalLike(operator, pattern, value, { maxLikeSteps: i % 2 === 0 ? 0 : null })
                const expected = referenceLike(pattern, value, ignoreCase)
                if (actual !== expected) {
                    throw new Error(
                        `mismatch for pattern ${JSON.stringify(pattern)}, value ${JSON.stringify(value)}, ` +
                            `ignoreCase ${ignoreCase}: got ${actual}, want ${expected}`,
                    )
                }
            }
        }
        // 120 000 comparisons: a slow CI runner needs more than the default 5 s.
    }, 30000)

    it('gives the same results as the RegExp translation', () => {
        const random = makeRandom(20261127)
        const patternAlphabet = [
            'a',
            'b',
            'A',
            '%',
            '%',
            '_',
            '\\',
            '.',
            '*',
            '(',
            '\n',
            'é',
            'É',
            'ß',
            'ſ',
            's',
            'K',
            'k',
        ]
        const valueAlphabet = [
            'a',
            'b',
            'A',
            'B',
            '%',
            '_',
            '\\',
            '.',
            '*',
            '(',
            '\n',
            '\r',
            ' ',
            'é',
            'É',
            'ß',
            'ſ',
            's',
            'S',
            'K',
            'k',
        ]
        for (let i = 0; i < 20000; i++) {
            const pattern = randomString(random, patternAlphabet, 6)
            const value = randomString(random, valueAlphabet, 8)
            for (const ignoreCase of [false, true]) {
                const operator = ignoreCase ? Operator.ILIKE : Operator.LIKE
                const actual = evalLike(operator, pattern, value)
                const expected = referenceLike(pattern, value, ignoreCase)
                if (actual !== expected) {
                    throw new Error(
                        `mismatch for pattern ${JSON.stringify(pattern)}, value ${JSON.stringify(value)}, ` +
                            `ignoreCase ${ignoreCase}: got ${actual}, want ${expected}`,
                    )
                }
            }
        }
    })
})
