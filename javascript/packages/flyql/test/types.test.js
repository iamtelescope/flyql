import { describe, it, expect } from 'vitest'
import {} from '../src/literal/literal_kind.js'
import { LiteralKind } from '../src/literal/literal_kind.js'

describe('LiteralKind', () => {
    const expectedValues = {
        INTEGER: 'int',
        BIGINT: 'bigint',
        FLOAT: 'float',
        STRING: 'string',
        BOOLEAN: 'bool',
        NULL: 'null',
        ARRAY: 'array',
        COLUMN: 'column',
        DATE: 'date',
        FUNCTION: 'function',
        PARAMETER: 'parameter',
        CONSTANT: 'constant',
    }

    it('should have all 12 type constants', () => {
        expect(Object.keys(LiteralKind)).toHaveLength(12)
    })

    it.each(Object.entries(expectedValues))('should have %s = "%s"', (key, value) => {
        expect(LiteralKind[key]).toBe(value)
    })

    it('should be frozen', () => {
        expect(Object.isFrozen(LiteralKind)).toBe(true)
    })

    it('should be importable from main index', async () => {
        const { LiteralKind: VT } = await import('../src/index.js')
        expect(VT).toBe(LiteralKind)
    })
})
