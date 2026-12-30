import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'
import { parse, parseToDicts, serialize, ParsedColumn, ParserError } from '../../src/columns/index.js'
import { loadTestData } from './helpers.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const CAPABILITIES = { transformers: true, renderers: true }
const PARSER_FILES = [
    'basic.json',
    'transformers.json',
    'renderers.json',
    'errors.json',
    'renderers_errors.json',
    'parameters.json',
]

const suite = JSON.parse(readFileSync(resolve(__dirname, '../../../../../tests-data/columns/serializer.json'), 'utf-8'))

// What a round trip must keep: all but the source text of the name.
function content(column) {
    return {
        segments: column.segments,
        transformers: column.transformers || [],
        alias: column.alias || null,
        renderers: column.renderers || [],
    }
}

describe('columns serializer: shared data', () => {
    for (const testCase of suite.tests) {
        it(testCase.name, () => {
            if (testCase.expected_result === 'error') {
                expect(() => serialize(testCase.columns)).toThrow(testCase.expected_error_contains)
                return
            }
            const text = serialize(testCase.columns)
            expect(text).toBe(testCase.expected_text)
            if (!text) {
                return
            }
            const parsed = parseToDicts(text, CAPABILITIES)
            expect(parsed.length).toBe(testCase.columns.length)
            parsed.forEach((got, index) => {
                const want = { segments: got.segments, ...testCase.columns[index] }
                expect(content(got)).toEqual(content(want))
            })
        })
    }
})

describe('columns serializer: round trip on the parser data', () => {
    let count = 0
    for (const filename of PARSER_FILES) {
        const data = loadTestData(filename)
        for (const testCase of data.tests) {
            const capabilities = testCase.capabilities ?? data.default_capabilities
            let first
            try {
                first = parse(testCase.input, capabilities)
            } catch (err) {
                if (err instanceof ParserError) {
                    continue
                }
                throw err
            }
            count += 1
            it(`${filename}: ${testCase.name}`, () => {
                const text = serialize(first)
                const second = parse(text, capabilities)
                expect(second.map((column) => column.asDict())).toEqual(first.map((column) => column.asDict()))
                expect(serialize(second)).toBe(text)
                // The plain-object form gives the same text.
                expect(serialize(first.map((column) => column.asDict()))).toBe(text)
            })
        }
    }

    it('runs on many inputs', () => {
        expect(count).toBeGreaterThanOrEqual(20)
    })
})

describe('columns serializer: host-built columns', () => {
    it('uses the name of a ParsedColumn with no key', () => {
        const column = new ParsedColumn('message', [{ name: 'upper', arguments: [] }], 'MSG')
        expect(serialize([column])).toBe('message|upper as MSG')
    })

    it('writes a BigInt argument as an integer', () => {
        const text = serialize([{ name: 'v', transformers: [{ name: 'f', arguments: [9007199254740993n] }] }])
        expect(text).toBe('v|f(9007199254740993)')
    })
})
