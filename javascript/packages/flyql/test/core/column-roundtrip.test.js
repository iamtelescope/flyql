import { describe, it, expect } from 'vitest'
import { parse, diagnose } from '../../src/index.js'
import { ColumnSchema } from '../../src/core/column.js'

// A column with a name of Object.prototype (`constructor`, `__proto__`) must
// stay in the schema after asPlainObject() and JSON. An assignment of the key
// `__proto__` to a plain object changes its prototype and makes no entry.
// See the security audit recheck of 2026-12-07 (R2-01).

function roundTrip(schema) {
    const plain = {}
    for (const [name, col] of Object.entries(schema.columns)) {
        Object.defineProperty(plain, name, { value: col.asPlainObject(), enumerable: true })
    }
    return ColumnSchema.fromPlainObject(JSON.parse(JSON.stringify(plain)))
}

function codes(query, schema) {
    return diagnose(parse(query).root, schema).map((d) => d.code)
}

describe('schema round trip keeps children with names of Object.prototype', () => {
    const source = JSON.parse(`{
        "data": {
            "type": "struct",
            "children": {
                "__proto__": {"type": "bool", "display_name": "Proto", "values": ["a"]},
                "constructor": {"type": "int"},
                "nested": {"type": "struct", "children": {"__proto__": {"type": "string"}}}
            }
        }
    }`)

    it('asPlainObject has the children as own entries', () => {
        const schema = ColumnSchema.fromPlainObject(source)
        const saved = JSON.parse(JSON.stringify(schema.get('data').asPlainObject()))
        expect(Object.keys(saved.children).sort()).toEqual(['__proto__', 'constructor', 'nested'])
        expect(Object.keys(saved.children.nested.children)).toEqual(['__proto__'])
    })

    it('types and metadata are the same after the round trip', () => {
        const restored = roundTrip(ColumnSchema.fromPlainObject(source))
        const proto = restored.resolve(['data', '__proto__'])
        expect(proto).not.toBeNull()
        expect(proto.type).toBe('bool')
        expect(proto.displayName).toBe('Proto')
        expect(proto.values).toEqual(['a'])
        expect(restored.resolve(['data', 'constructor']).type).toBe('int')
        expect(restored.resolve(['data', 'nested', '__proto__']).type).toBe('string')
    })

    it('diagnostics are the same before and after the round trip', () => {
        const schema = ColumnSchema.fromPlainObject(source)
        const restored = roundTrip(schema)
        for (const query of [
            'data.__proto__|len>1',
            'data.__proto__',
            'data.constructor=1',
            'data.nested.__proto__="x"',
            'data.toString',
        ]) {
            expect(codes(query, restored)).toEqual(codes(query, schema))
        }
        expect(codes('data.__proto__|len>1', restored)).toEqual(['chain_type'])
        expect(codes('data.toString', restored)).toEqual(['unknown_column'])
    })

    it('a permissive parent keeps the type of a declared child', () => {
        const schema = ColumnSchema.fromPlainObject(
            JSON.parse('{"data": {"type": "json", "children": {"__proto__": {"type": "bool"}}}}'),
        )
        expect(codes('data.__proto__|len>1', roundTrip(schema))).toEqual(['chain_type'])
    })
})
