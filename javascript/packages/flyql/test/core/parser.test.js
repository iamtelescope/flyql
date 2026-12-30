import { describe, it, expect } from 'vitest'
import { parse, Parser, ParserError, ErrorEntry } from '../../src/index.js'
import {
    CORE_PARSER_REGISTRY,
    ERR_EMPTY_INPUT,
    ERR_MAX_CONDITIONS_EXCEEDED,
    ERR_MAX_DEPTH_EXCEEDED,
    ERR_UNCLOSED_STRING,
    ERR_UNEXPECTED_EOF,
    ERR_UNMATCHED_PAREN_AT_EOF,
} from '../../src/errors_generated.js'
import { parse as parseColumns } from '../../src/columns/index.js'
import { loadTestData, astToDict, compareAst, formatAstMismatchMessage, normalizeAstForComparison } from '../helpers.js'

function buildNestedQuery(depth) {
    return '('.repeat(depth) + 'a=1' + ')'.repeat(depth)
}

function runTestCase(testCase) {
    if (testCase.expected_result === 'error') {
        expect(() => parse(testCase.input)).toThrow(ParserError)

        try {
            parse(testCase.input)
        } catch (error) {
            if (testCase.expected_error) {
                const expectedError = testCase.expected_error

                if (expectedError.errno) {
                    expect(error.errno).toBe(expectedError.errno)
                }

                if (expectedError.errno_options) {
                    expect(expectedError.errno_options).toContain(error.errno)
                }

                if (expectedError.message_contains) {
                    expect(error.message).toContain(expectedError.message_contains)
                }
            }
        }
    } else {
        const result = parse(testCase.input)
        const actualAst = normalizeAstForComparison(astToDict(result.root))
        const expectedAst = testCase.expected_ast

        const isMatch = compareAst(actualAst, expectedAst)
        if (!isMatch) {
            throw new Error(formatAstMismatchMessage(testCase.name, testCase.input, expectedAst, actualAst))
        }
    }
}

describe('Parser Basic Tests', () => {
    const testData = loadTestData('basic.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Unicode Tests', () => {
    const testData = loadTestData('unicode.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Boolean Tests', () => {
    const testData = loadTestData('boolean.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Complex Tests', () => {
    const testData = loadTestData('complex.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Syntax Tests', () => {
    const testData = loadTestData('syntax.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Whitespace Tests', () => {
    const testData = loadTestData('whitespace.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Error Tests', () => {
    const testData = loadTestData('errors.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Quoted Keys Tests', () => {
    const testData = loadTestData('quoted_keys.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Truthy Tests', () => {
    const testData = loadTestData('truthy.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Not Tests', () => {
    const testData = loadTestData('not.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Int64 Tests', () => {
    const testData = loadTestData('int64.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Has Tests', () => {
    const testData = loadTestData('has.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Escaped Quotes in Values Tests', () => {
    const testData = loadTestData('escaped_quotes_in_values.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Types Tests', () => {
    const testData = loadTestData('types.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Null Errors Tests', () => {
    const testData = loadTestData('null_errors.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Like Tests', () => {
    const testData = loadTestData('like.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Functions Tests', () => {
    const testData = loadTestData('functions.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Parameters Tests', () => {
    const testData = loadTestData('parameters.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('Parser Precedence Tests', () => {
    const testData = loadTestData('precedence.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            runTestCase(testCase)
        })
    })
})

describe('normalizeAstForComparison idempotent on canonical trees', () => {
    const testData = loadTestData('precedence.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            const result = parse(testCase.input)
            const raw = astToDict(result.root)
            const normalized = normalizeAstForComparison(raw)
            if (JSON.stringify(normalized) !== JSON.stringify(raw)) {
                throw new Error(
                    `normalizeAstForComparison is not idempotent on ${testCase.name}\n` +
                        `raw:        ${JSON.stringify(raw)}\n` +
                        `normalized: ${JSON.stringify(normalized)}`,
                )
            }
        })
    })
})

describe('Parser Precedence Raw AST Shape', () => {
    const testData = loadTestData('precedence.json')

    testData.tests.forEach((testCase) => {
        it(`${testCase.name} (raw)`, () => {
            const result = parse(testCase.input)
            const actualRaw = astToDict(result.root)
            // Drop JS-only value_bigint flag for cross-language comparison
            const strip = (n) => {
                if (!n) return n
                if (n.expression && 'value_bigint' in n.expression) {
                    const { value_bigint: _, ...rest } = n.expression
                    n = { ...n, expression: rest }
                }
                if (n.left) n.left = strip(n.left)
                if (n.right) n.right = strip(n.right)
                return n
            }
            const stripped = strip(actualRaw)
            if (JSON.stringify(stripped) !== JSON.stringify(testCase.expected_ast)) {
                throw new Error(
                    formatAstMismatchMessage(testCase.name, testCase.input, testCase.expected_ast, stripped),
                )
            }
        })
    })
})

describe('Parser Hyphen Keys Tests', () => {
    it('should parse unquoted keys with hyphens correctly', () => {
        // Test simple hyphenated key
        const result1 = parse('user-id = 123')
        expect(result1.root.left.expression.key.segments).toEqual(['user-id'])
        expect(result1.root.left.expression.value).toBe(123)

        // Test multi-segment key with hyphens
        const result2 = parse('data.user-identifier = "john-doe"')
        expect(result2.root.left.expression.key.segments).toEqual(['data', 'user-identifier'])
        expect(result2.root.left.expression.value).toBe('john-doe')
    })
})

describe('max_depth fixture', () => {
    const testData = loadTestData('max_depth.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            let query
            if ('literal_query' in testCase) {
                query = testCase.literal_query
            } else {
                const prefix = testCase.query_prefix || ''
                const suffix = testCase.query_suffix || ''
                query = prefix + buildNestedQuery(testCase.depth) + suffix
            }

            const parser = new Parser()
            if (testCase.parser_config && 'max_depth' in testCase.parser_config) {
                parser.maxDepth = testCase.parser_config.max_depth
            }

            parser.parse(query, false)

            if (testCase.expected_result === 'error') {
                expect(parser.errno).not.toBe(0)
                const expected = testCase.expected_error || {}
                if ('errno' in expected) {
                    expect(parser.errno).toBe(expected.errno)
                }
                if ('message_contains' in expected) {
                    expect(parser.errorText).toContain(expected.message_contains)
                }
                if ('message_equals' in expected) {
                    expect(parser.errorText).toBe(expected.message_equals)
                }
            } else {
                expect(parser.errno).toBe(0)
                expect(parser.root).not.toBeNull()
            }
        })
    })
})

describe('max_conditions fixture', () => {
    const testData = loadTestData('max_conditions.json')

    testData.tests.forEach((testCase) => {
        it(testCase.name, () => {
            const query =
                'literal_query' in testCase
                    ? testCase.literal_query
                    : Array(testCase.count)
                          .fill('a=1')
                          .join(testCase.separator || ' or ')

            const parser = new Parser()
            if (testCase.parser_config && 'max_conditions' in testCase.parser_config) {
                parser.maxConditions = testCase.parser_config.max_conditions
            }

            parser.parse(query, false)

            if (testCase.expected_result === 'error') {
                expect(parser.errno).toBe(testCase.expected_error.errno)
                expect(parser.errorText).toBe(testCase.expected_error.message_equals)
            } else {
                expect(parser.errno).toBe(0)
                expect(parser.root).not.toBeNull()
            }
        })
    })

    it('the error is thrown with its registry entry', () => {
        let caught = null
        try {
            parse(Array(513).fill('a=1').join(' or '))
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(ParserError)
        expect(caught.errno).toBe(ERR_MAX_CONDITIONS_EXCEEDED)
        expect(caught.message).toBe('maximum number of conditions exceeded (512)')
        expect(caught.error.name).toBe('ERR_MAX_CONDITIONS_EXCEEDED')
    })

    it('syntax error takes precedence over the condition limit', () => {
        const parser = new Parser()
        parser.maxConditions = 1
        parser.parse('a== or b=1 or c=1', false)
        expect(parser.errno).not.toBe(0)
        expect(parser.errno).not.toBe(ERR_MAX_CONDITIONS_EXCEEDED)
    })
})

describe('max_transformers fixture', () => {
    it.each(loadTestData('max_transformers.json').tests)('$name', (testCase) => {
        const chain = 'a' + '|f'.repeat(testCase.count)
        const capabilities = { transformers: true }
        if ('max_transformers' in testCase) capabilities.maxTransformers = testCase.max_transformers
        const filter = `b = 1 or ${chain} = 1`
        const parsers = [
            () => new Parser(capabilities).parse(filter),
            () => new Parser().parse(filter, true, false, capabilities),
            () => parse(filter, true, false, capabilities),
            () => parseColumns(`b, ${chain}, c`, capabilities),
            () => parseColumns(`b, ${chain}`, capabilities),
            () => parseColumns(`b, ${chain} as c`, capabilities),
        ]
        parsers.forEach((run, i) => {
            if (!('exceeded' in testCase)) {
                run()
                return
            }
            const limit = testCase.exceeded
            let caught = null
            try {
                run()
            } catch (error) {
                caught = error
            }
            expect(caught.message).toContain(`maximum number of transformers exceeded (${limit})`)
            expect(caught.errno).toBe(i < 3 ? 81 : 22)
            const start = (i < 3 ? 11 : 5) + 2 * limit
            expect(caught.range.start).toBe(start)
            expect(caught.range.end).toBe(i < 3 ? 9 + chain.length : start + 1)
        })
    })
})

describe('Parser Max Depth Direct Tests', () => {
    it('default maxDepth allows 128', () => {
        const parser = new Parser()
        parser.parse(buildNestedQuery(128))
        expect(parser.root).not.toBeNull()
    })

    it('default maxDepth rejects 129 with errno and message', () => {
        let caught = null
        try {
            new Parser().parse(buildNestedQuery(129))
        } catch (error) {
            caught = error
        }
        expect(caught).toBeInstanceOf(ParserError)
        expect(caught.errno).toBe(ERR_MAX_DEPTH_EXCEEDED)
        expect(caught.message).toBe('maximum nesting depth exceeded (128)')
    })

    it('zero disables limit', () => {
        const parser = new Parser()
        parser.maxDepth = 0
        parser.parse(buildNestedQuery(500))
        expect(parser.root).not.toBeNull()
    })

    it('negative disables limit', () => {
        const parser = new Parser()
        parser.maxDepth = -1
        parser.parse(buildNestedQuery(500))
        expect(parser.root).not.toBeNull()
    })

    it('_depth is zero after successful parse', () => {
        const parser = new Parser()
        parser.parse('(a=1)')
        expect(parser._depth).toBe(0)
    })

    it('_depth reset at top of parse after error', () => {
        // JS parse() does not reset instance state broadly (pre-existing hazard).
        // The second parse short-circuits on state=ERROR, but the top-of-parse
        // `this._depth = 0` still runs — which is all this test verifies.
        const parser = new Parser()
        parser.parse('(((', false)
        expect(parser.errno).not.toBe(0)
        parser.parse('(a=1)', false)
        expect(parser._depth).toBe(0)
    })

    it('max-depth error surfaces without raise', () => {
        const parser = new Parser()
        parser.parse(buildNestedQuery(129), false)
        expect(parser.errno).toBe(ERR_MAX_DEPTH_EXCEEDED)
        expect(parser.errorText).toContain('maximum nesting depth exceeded')
    })

    it('syntax error takes precedence over depth', () => {
        // `==` is a syntax error, and the parser stops on the first error.
        // Even though 9 `(` chars would blow past maxDepth=2, the syntax
        // error at position 3 fires first.
        const parser = new Parser()
        parser.maxDepth = 2
        parser.parse('(a== (((((((((', false)
        expect(parser.errno).not.toBe(0)
        expect(parser.errno).not.toBe(ERR_MAX_DEPTH_EXCEEDED)
    })
})

describe('capabilities stub', () => {
    const text = 'a = b'
    const baseline = astToDict(parse(text).root)

    const cases = [
        { name: 'top-level no capabilities', build: () => parse(text).root },
        { name: 'top-level explicit empty capabilities', build: () => parse(text, true, false, {}).root },
        {
            name: 'top-level capabilities with future flag',
            build: () => parse(text, true, false, { future_flag: true }).root,
        },
        {
            name: 'instance no capabilities either layer',
            build: () => {
                const p = new Parser()
                p.parse(text)
                return p.root
            },
        },
        {
            name: 'instance capabilities at construction',
            build: () => {
                const p = new Parser({})
                p.parse(text)
                return p.root
            },
        },
        {
            name: 'instance capabilities at parse call',
            build: () => {
                const p = new Parser()
                p.parse(text, true, false, {})
                return p.root
            },
        },
        {
            name: 'instance capabilities both layers distinct values',
            build: () => {
                const p = new Parser({ k: 1 })
                p.parse(text, true, false, { k: 2 })
                return p.root
            },
        },
    ]

    cases.forEach(({ name, build }) => {
        it(name, () => {
            const root = build()
            expect(root).not.toBeNull()
            const got = astToDict(root)
            expect(compareAst(got, baseline)).toBe(true)
        })
    })

    it('does not add a _capabilities field to Parser instances', () => {
        const bareInstance = new Parser()
        const capsInstance = new Parser({ x: 1 })
        for (const instance of [bareInstance, capsInstance]) {
            expect(Object.getOwnPropertyNames(instance).includes('_capabilities')).toBe(false)
            expect(Object.keys(instance).includes('_capabilities')).toBe(false)
        }
    })
})

describe('ParserError.error population', () => {
    const cases = [
        { query: '', errno: ERR_EMPTY_INPUT },
        { query: "a='unclosed", errno: ERR_UNCLOSED_STRING },
        { query: '(a=1', errno: ERR_UNMATCHED_PAREN_AT_EOF },
        { query: 'a= ', errno: ERR_UNEXPECTED_EOF },
        { query: '('.repeat(200) + 'a=1' + ')'.repeat(200), errno: ERR_MAX_DEPTH_EXCEEDED },
    ]

    it.each(cases)('populates error for errno=$errno', ({ query, errno }) => {
        let caught
        try {
            parse(query)
        } catch (e) {
            caught = e
        }
        expect(caught).toBeInstanceOf(ParserError)
        expect(caught.errno).toBe(errno)
        expect(caught.error).not.toBeNull()
        expect(caught.error).toBeInstanceOf(ErrorEntry)
        expect(caught.error.code).toBe(errno)
        expect(caught.error.name).toBe(CORE_PARSER_REGISTRY[errno].name)
    })

    it('direct ParserError construction with unknown errno yields error=null', () => {
        const e = new ParserError('msg', 99999)
        expect(e.errno).toBe(99999)
        expect(e.error).toBeNull()
    })
})
