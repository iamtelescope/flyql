import { describe, it, expect } from 'vitest'
import {
    UpperTransformer,
    LowerTransformer,
    LenTransformer,
    SplitTransformer,
    Transformer,
    sqlStringLiteral,
} from '../../src/transformers/index.js'
import { Type } from '../../src/flyql_type.js'

describe('Transformer base', () => {
    class _Stub extends Transformer {
        get name() {
            return 'stub'
        }
        get inputType() {
            return Type.String
        }
        get outputType() {
            return Type.String
        }
        sql() {
            return 'STUB'
        }
        apply(v) {
            return v
        }
    }

    it('defaults description to empty string', () => {
        expect(new _Stub().description).toBe('')
    })
})

describe('UpperTransformer', () => {
    const t = new UpperTransformer()

    it('has correct name', () => {
        expect(t.name).toBe('upper')
    })

    it('has description', () => {
        expect(t.description).toBe('Convert the string to uppercase.')
    })

    it('has correct input type', () => {
        expect(t.inputType).toBe(Type.String)
    })

    it('has correct output type', () => {
        expect(t.outputType).toBe(Type.String)
    })

    it.each([
        ['clickhouse', 'col', 'upper(col)'],
        ['postgresql', 'col', 'UPPER(col)'],
        ['starrocks', 'col', 'UPPER(col)'],
    ])('sql(%s, %s) returns %s', (dialect, col, expected) => {
        expect(t.sql(dialect, col)).toBe(expected)
    })

    it('apply converts to uppercase', () => {
        expect(t.apply('hello')).toBe('HELLO')
    })

    it('apply handles mixed case', () => {
        expect(t.apply('Hello World')).toBe('HELLO WORLD')
    })
})

describe('LowerTransformer', () => {
    const t = new LowerTransformer()

    it('has correct name', () => {
        expect(t.name).toBe('lower')
    })

    it('has description', () => {
        expect(t.description).toBe('Convert the string to lowercase.')
    })

    it('has correct input type', () => {
        expect(t.inputType).toBe(Type.String)
    })

    it('has correct output type', () => {
        expect(t.outputType).toBe(Type.String)
    })

    it.each([
        ['clickhouse', 'col', 'lower(col)'],
        ['postgresql', 'col', 'LOWER(col)'],
        ['starrocks', 'col', 'LOWER(col)'],
    ])('sql(%s, %s) returns %s', (dialect, col, expected) => {
        expect(t.sql(dialect, col)).toBe(expected)
    })

    it('apply converts to lowercase', () => {
        expect(t.apply('HELLO')).toBe('hello')
    })
})

describe('LenTransformer', () => {
    const t = new LenTransformer()

    it('has correct name', () => {
        expect(t.name).toBe('len')
    })

    it('has description', () => {
        expect(t.description).toBe('Return the length of the string.')
    })

    it('has correct input type', () => {
        expect(t.inputType).toBe(Type.String)
    })

    it('has correct output type', () => {
        expect(t.outputType).toBe(Type.Int)
    })

    it.each([
        ['clickhouse', 'col', 'length(col)'],
        ['postgresql', 'col', 'LENGTH(col)'],
        ['starrocks', 'col', 'LENGTH(col)'],
    ])('sql(%s, %s) returns %s', (dialect, col, expected) => {
        expect(t.sql(dialect, col)).toBe(expected)
    })

    it('apply returns string length', () => {
        expect(t.apply('hello')).toBe(5)
    })

    it('apply returns 0 for empty string', () => {
        expect(t.apply('')).toBe(0)
    })
})

describe('SplitTransformer', () => {
    const t = new SplitTransformer()

    it('has correct name', () => {
        expect(t.name).toBe('split')
    })

    it('has description', () => {
        expect(t.description).toBe('Split the string into an array by a delimiter.')
    })

    it('has correct input type', () => {
        expect(t.inputType).toBe(Type.String)
    })

    it('has correct output type', () => {
        expect(t.outputType).toBe(Type.Array)
    })

    it('has argument schema', () => {
        expect(t.argSchema).toHaveLength(1)
        expect(t.argSchema[0].type).toBe(Type.String)
        expect(t.argSchema[0].required).toBe(false)
    })

    describe('sql', () => {
        it('clickhouse single-char delimiter uses splitByChar', () => {
            expect(t.sql('clickhouse', 'col', [','])).toBe("splitByChar(',', col)")
        })

        it('clickhouse multi-char delimiter uses splitByString', () => {
            expect(t.sql('clickhouse', 'col', ['::'])).toBe("splitByString('::', col)")
        })

        it('postgresql uses STRING_TO_ARRAY', () => {
            expect(t.sql('postgresql', 'col', [','])).toBe("STRING_TO_ARRAY(col, ',')")
        })

        it('starrocks uses SPLIT', () => {
            expect(t.sql('starrocks', 'col', [','])).toBe("SPLIT(col, ',')")
        })

        it('defaults to comma delimiter', () => {
            expect(t.sql('clickhouse', 'col')).toBe("splitByChar(',', col)")
        })
    })

    describe('apply', () => {
        it('splits by given delimiter', () => {
            expect(t.apply('a,b,c', [','])).toEqual(['a', 'b', 'c'])
        })

        it('defaults to comma delimiter', () => {
            expect(t.apply('a,b,c')).toEqual(['a', 'b', 'c'])
        })
    })

    describe('sql escaping', () => {
        it('escapes single quotes in delimiter', () => {
            const sql = t.sql('clickhouse', 'col', ["'"])
            expect(sql).toContain("\\'")
        })

        it('escapes backslashes in delimiter', () => {
            const sql = t.sql('clickhouse', 'col', ['\\'])
            expect(sql).toContain('\\\\')
        })

        it('escapes backslash-quote sequence correctly', () => {
            const sql = t.sql('clickhouse', 'col', ["\\'"])
            const innerMatch = sql.match(/splitByString\('(.+)',/)
            expect(innerMatch).not.toBeNull()
            expect(innerMatch[1]).toBe("\\\\\\'")
        })

        it('postgresql plain delimiter stays a plain literal', () => {
            expect(t.sql('postgresql', 'col', [','])).toBe("STRING_TO_ARRAY(col, ',')")
        })

        it('postgresql quote uses an escape-string literal', () => {
            // With standard_conforming_strings=on, a backslash is a literal
            // character in a plain '...' literal. Thus \' must be in E'...'.
            const sql = t.sql('postgresql', 'col', ["'))) OR TRUE --"])
            expect(sql).toBe("STRING_TO_ARRAY(col, E'\\'))) OR TRUE --')")
        })

        it('postgresql backslash uses an escape-string literal', () => {
            expect(t.sql('postgresql', 'col', ['\\'])).toBe("STRING_TO_ARRAY(col, E'\\\\')")
        })

        it('starrocks quote is escaped', () => {
            expect(t.sql('starrocks', 'col', ["'"])).toBe("SPLIT(col, '\\'')")
        })
    })
})

describe('sqlStringLiteral', () => {
    it('keeps a plain value in a plain literal', () => {
        for (const dialect of ['clickhouse', 'postgresql', 'starrocks']) {
            expect(sqlStringLiteral(dialect, 'a,b')).toBe("'a,b'")
        }
    })

    it('escapes quote and backslash for each dialect', () => {
        expect(sqlStringLiteral('clickhouse', "a'b\\")).toBe("'a\\'b\\\\'")
        expect(sqlStringLiteral('starrocks', "a'b\\")).toBe("'a\\'b\\\\'")
        expect(sqlStringLiteral('postgresql', "a'b\\")).toBe("E'a\\'b\\\\'")
    })

    it('escapes control characters', () => {
        expect(sqlStringLiteral('postgresql', 'a\nb')).toBe("E'a\\nb'")
        expect(sqlStringLiteral('clickhouse', 'a\nb')).toBe("'a\\nb'")
    })

    it('accepts a non-string value', () => {
        expect(sqlStringLiteral('postgresql', 5)).toBe("'5'")
    })
})

describe('SQL nesting', () => {
    it('upper then len in postgresql', () => {
        const upper = new UpperTransformer()
        const len = new LenTransformer()
        let result = 'field'
        result = upper.sql('postgresql', result)
        result = len.sql('postgresql', result)
        expect(result).toBe('LENGTH(UPPER(field))')
    })

    it('lower then len in clickhouse', () => {
        const lower = new LowerTransformer()
        const len = new LenTransformer()
        let result = 'field'
        result = lower.sql('clickhouse', result)
        result = len.sql('clickhouse', result)
        expect(result).toBe('length(lower(field))')
    })
})
