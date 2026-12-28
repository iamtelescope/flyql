import { describe, it, expect } from 'vitest'
import { ArgSpec, Transformer, TransformerRegistry, defaultRegistry } from '../../src/transformers/index.js'
import { Type } from '../../src/flyql_type.js'

class AnyOutputTransformer extends Transformer {
    get name() {
        return 'any_output'
    }
    get inputType() {
        return Type.String
    }
    get outputType() {
        return Type.Any
    }
    sql(dialect, columnRef) {
        return columnRef
    }
    apply(value) {
        return value
    }
}

class AnyArgTransformer extends Transformer {
    get name() {
        return 'any_arg'
    }
    get inputType() {
        return Type.String
    }
    get outputType() {
        return Type.String
    }
    get argSchema() {
        return [new ArgSpec(Type.Any, true)]
    }
    sql(dialect, columnRef) {
        return columnRef
    }
    apply(value) {
        return value
    }
}

describe('Empty TransformerRegistry', () => {
    it('has no transformers', () => {
        const registry = new TransformerRegistry()
        expect(registry.names()).toEqual([])
        for (const name of defaultRegistry().names()) {
            expect(registry.get(name)).toBeNull()
        }
    })

    it('accepts a built-in transformer and stays independent of other instances', () => {
        const registry = new TransformerRegistry()
        registry.register(defaultRegistry().get('upper'))
        expect(registry.names()).toEqual(['upper'])
        expect(new TransformerRegistry().get('upper')).toBeNull()
    })
})

describe('defaultRegistry', () => {
    it('has the built-in transformers in the order of registration', () => {
        expect(defaultRegistry().names()).toEqual([
            'upper',
            'lower',
            'len',
            'split',
            'int',
            'toint',
            'float',
            'tofloat',
        ])
    })

    it('has toint and tofloat as second names of int and float', () => {
        const registry = defaultRegistry()
        for (const [alias, name] of [
            ['toint', 'int'],
            ['tofloat', 'float'],
        ]) {
            const a = registry.get(alias)
            const t = registry.get(name)
            expect(a.inputType).toBe(Type.Any)
            expect(a.outputType).toBe(t.outputType)
            expect(a.argSchema).toEqual([])
            expect(a.description).toBe(`The same as \`${name}\`.`)
            for (const dialect of ['clickhouse', 'postgresql', 'starrocks']) {
                expect(a.sql(dialect, 'c')).toBe(t.sql(dialect, 'c'))
            }
            expect(a.apply('7')).toBe(7)
        }
    })
})

describe('cast transformers', () => {
    const int = defaultRegistry().get('int')
    const float = defaultRegistry().get('float')

    it('int follows the value table', () => {
        expect(int.apply('500')).toBe(500)
        expect(int.apply('-5')).toBe(-5)
        expect(int.apply('+5')).toBe(5)
        expect(int.apply('007')).toBe(7)
        expect(int.apply(500)).toBe(500)
        expect(int.apply(500n)).toBe(500)
        for (const bad of ['500.5', '1e3', 'abc', '', ' 500 ', '500\n', '0x10', 'true', true, false, 500.5, {}, []]) {
            expect(int.apply(bad)).toBeNull()
        }
        expect(int.apply(NaN)).toBeNull()
        expect(int.apply(Infinity)).toBeNull()
    })

    it('int keeps an integer out of the safe integer range exact, as a BigInt', () => {
        expect(int.apply('9007199254740991')).toBe(9007199254740991)
        expect(int.apply('9007199254740993')).toBe(9007199254740993n)
        expect(int.apply('9223372036854775807')).toBe(9223372036854775807n)
        expect(int.apply('-9223372036854775808')).toBe(-9223372036854775808n)
        expect(int.apply('9223372036854775808')).toBeNull()
        expect(int.apply('-9223372036854775809')).toBeNull()
        expect(int.apply(9223372036854775807n)).toBe(9223372036854775807n)
        expect(int.apply(9223372036854775808n)).toBeNull()
        // 2^63 as a number is out of the range of Int64.
        expect(int.apply(9223372036854775808)).toBeNull()
    })

    it('float follows the value table', () => {
        expect(float.apply('500')).toBe(500)
        expect(float.apply('500.5')).toBe(500.5)
        expect(float.apply('1e3')).toBe(1000)
        expect(float.apply('5.')).toBe(5)
        expect(float.apply('.5')).toBe(0.5)
        expect(float.apply('-5')).toBe(-5)
        expect(float.apply('9223372036854775808')).toBe(9223372036854775808)
        expect(float.apply(12)).toBe(12)
        expect(float.apply(12n)).toBe(12)
        const bad = ['abc', '', ' 500 ', '500\n', '0x10', 'true', 'nan', 'inf', 'Infinity', '1e999', '.', true, {}]
        for (const value of bad) {
            expect(float.apply(value)).toBeNull()
        }
        expect(float.apply(NaN)).toBeNull()
        expect(float.apply(-Infinity)).toBeNull()
    })
})

describe('TransformerRegistry rejects Type.Any', () => {
    it('rejects Any as outputType at register-time', () => {
        const registry = new TransformerRegistry()
        expect(() => registry.register(new AnyOutputTransformer())).toThrow(/output_type/)
    })

    it('rejects Any as ArgSpec.type at register-time', () => {
        const registry = new TransformerRegistry()
        expect(() => registry.register(new AnyArgTransformer())).toThrow(/ArgSpec\.type/)
    })
})
