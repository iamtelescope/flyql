import { describe, it, expect } from 'vitest'
import { Parameter } from '../../src/index.js'
import { bindParams, parameters, parse, serialize, Parser } from '../../src/columns/index.js'
import { loadCases } from './helpers.js'

const CAPABILITIES = { transformers: true, renderers: true }

describe('column list parameters', () => {
    it.each(loadCases('columns_bind'))('$name', (testCase) => {
        const columns = parse(testCase.input, CAPABILITIES)
        const options = { allowUnused: testCase.allow_unused, interpolate: testCase.interpolate }
        if (testCase.expected_result === 'error') {
            expect(() => bindParams(columns, testCase.params, options)).toThrow(testCase.expected_error_contains)
            return
        }
        expect(bindParams(columns, testCase.params, options)).toBe(columns)
        expect(columns.map((column) => column.asDict())).toEqual(testCase.expected_columns)
    })

    it('lists the parameters', () => {
        const columns = parse("é|f($x, '${y}') as b|tag($1), c|f( ${z} )", CAPABILITIES)
        const list = (options) =>
            parameters(columns, options).map((ref) => [ref.name, ref.location, ref.range.start, ref.range.end])
        expect(list()).toEqual([
            ['x', 'transformer_argument', 4, 6],
            ['1', 'renderer_argument', 25, 27],
            ['z', 'transformer_argument', 35, 39],
        ])
        expect(list({ interpolate: true })[1]).toEqual(['y', 'template', 9, 13])
    })

    it('does not write a parameter name that is not correct', () => {
        for (const param of [new Parameter('a-b', false), new Parameter('a', true), new Parameter('{a}', false)]) {
            const column = { name: 'c', transformers: [{ name: 'f', arguments: [param] }] }
            expect(() => serialize([column])).toThrow('is not correct')
        }
    })

    it('gives a type to the characters of a parameter', () => {
        const parser = new Parser(CAPABILITIES)
        parser.parse('a|f($x )')
        expect(parser.typedChars.filter(([, type]) => type === 'flyqlParameter').map(([c]) => c.value)).toEqual([
            '$',
            'x',
        ])
    })
})
