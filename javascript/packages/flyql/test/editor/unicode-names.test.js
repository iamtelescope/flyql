// Unquoted names with letters and digits of other scripts (Cyrillic, CJK,
// Greek, accented Latin). Python and Go accept them, so the JavaScript parsers
// and the editor must accept them too.

import { describe, it, expect } from 'vitest'
import { Char, parse, tokenize, ColumnSchema } from '../../src/index.js'
import { Char as ColumnsChar } from '../../src/columns/char.js'
import { Parser as ColumnsParser } from '../../src/columns/index.js'
import { EditorEngine } from '../../src/editor/engine.js'
import { ColumnsEngine } from '../../src/editor/columns-engine.js'
import { getKeySuggestions } from '../../src/editor/suggestions.js'

const LETTERS_AND_DIGITS = ['я', 'Я', 'ё', '名', 'é', 'ñ', 'ώ', 'ß', 'ا', '٣', '५']
const NOT_LETTERS_OR_DIGITS = ['€', '№', '«', '—', '…', ' ', '​', '½', '²', '😀'[0], '😀'[1]]

const COLUMNS_PLAIN = {
    имя: { type: 'string', suggest: true },
    город: { type: 'string', suggest: true },
    名前: { type: 'string', suggest: true },
    message: { type: 'string', suggest: true },
    данные: {
        type: 'struct',
        suggest: true,
        children: {
            город: { type: 'string', suggest: true },
            страна: { type: 'string', suggest: true },
        },
    },
}
const COLUMNS = ColumnSchema.fromPlainObject(COLUMNS_PLAIN)

function firstExpression(node) {
    if (!node) return null
    return node.expression || firstExpression(node.left) || firstExpression(node.right)
}

describe('unquoted non-ASCII names: character rules', () => {
    it.each(LETTERS_AND_DIGITS)('query parser accepts %j in a key', (value) => {
        expect(new Char(value, 0, 0, 0).isKey()).toBe(true)
    })

    it.each(NOT_LETTERS_OR_DIGITS)('query parser rejects %j in a key', (value) => {
        expect(new Char(value, 0, 0, 0).isKey()).toBe(false)
    })

    it.each(LETTERS_AND_DIGITS)('column parser accepts %j in a column name and a transformer name', (value) => {
        const char = new ColumnsChar(value, 0, 0, 0)
        expect(char.isColumnValue()).toBe(true)
        expect(char.isTransformerValue()).toBe(true)
    })

    it.each(NOT_LETTERS_OR_DIGITS)('column parser rejects %j in a column name and a transformer name', (value) => {
        const char = new ColumnsChar(value, 0, 0, 0)
        expect(char.isColumnValue()).toBe(false)
        expect(char.isTransformerValue()).toBe(false)
    })

    it('keeps the ASCII rules', () => {
        for (const value of ['a', 'Z', '0', '_', '.', ':', '/', '-', '@', '|']) {
            expect(new Char(value, 0, 0, 0).isKey()).toBe(true)
        }
        for (const value of [' ', '!', '=', '(', ')', "'", '"', '$', '#', '`']) {
            expect(new Char(value, 0, 0, 0).isKey()).toBe(false)
        }
    })
})

describe('unquoted non-ASCII names: query parser', () => {
    it('parses a key and gives ranges in code points', () => {
        const result = parse("имя='алиса' and данные.город='москва'")
        const left = result.root.left.expression
        const right = result.root.right.expression
        expect(left.key.segments).toEqual(['имя'])
        expect(left.key.segmentRanges[0]).toMatchObject({ start: 0, end: 3 })
        expect(right.key.segments).toEqual(['данные', 'город'])
        expect(right.key.segmentRanges[0]).toMatchObject({ start: 16, end: 22 })
        expect(right.key.segmentRanges[1]).toMatchObject({ start: 23, end: 28 })
    })

    it('accepts a letter outside the Basic Multilingual Plane', () => {
        // U+1D4D0 is a letter. The query parser reads code points, not UTF-16
        // code units, so the surrogate pair is one character.
        const result = parse("\u{1D4D0}b='x'")
        expect(firstExpression(result.root).key.segments).toEqual(['\u{1D4D0}b'])
        expect(firstExpression(result.root).key.segmentRanges[0]).toMatchObject({ start: 0, end: 2 })
    })

    it('rejects an emoji in an unquoted key', () => {
        expect(() => parse("😀='x'")).toThrow()
        expect(firstExpression(parse("'😀'='x'").root).key.segments).toEqual(['😀'])
    })

    it('still rejects a symbol at the start of a key', () => {
        expect(() => parse("€='x'")).toThrow()
    })
})

describe('unquoted non-ASCII names: column parser and tokenizer', () => {
    it('parses column names, an alias and a transformer argument', () => {
        const parser = new ColumnsParser({ transformers: true })
        parser.parse('имя, данные.город as г, 名前|split("é")')
        const names = parser.columns.map((c) => c.name)
        expect(names).toEqual(['имя', 'данные.город', '名前'])
        expect(parser.columns[1].alias).toBe('г')
        expect(parser.columns[2].transformers[0].arguments).toEqual(['é'])
    })

    it('needs quotes for a letter outside the Basic Multilingual Plane in a column name', () => {
        // The column parser reads UTF-16 code units, so it sees two surrogates.
        const parser = new ColumnsParser({ transformers: true })
        expect(() => parser.parse('\u{1D4D0}b')).toThrow()
    })

    it('gives column tokens for non-ASCII names', () => {
        const tokens = tokenize('имя, город as г', { mode: 'columns' })
        expect(tokens.map((t) => [t.text, t.type])).toEqual([
            ['имя', 'column'],
            [',', 'operator'],
            [' ', 'space'],
            ['город', 'column'],
            [' ', 'space'],
            ['as', 'aliasOperator'],
            [' ', 'space'],
            ['г', 'alias'],
        ])
        expect(tokens[3]).toMatchObject({ start: 5, end: 10 })
    })

    it('gives query tokens for non-ASCII names', () => {
        const tokens = tokenize("имя='x'", { mode: 'query' })
        expect(tokens[0]).toMatchObject({ text: 'имя', type: 'flyqlKey', start: 0, end: 3 })
    })
})

describe('unquoted non-ASCII names: editor', () => {
    it('suggests a column for a non-ASCII prefix', () => {
        expect(getKeySuggestions(COLUMNS, 'го').map((s) => s.label)).toEqual(['город'])
        expect(getKeySuggestions(COLUMNS, '名').map((s) => s.label)).toEqual(['名前'])
    })

    it('suggests a nested column for a non-ASCII path', () => {
        const labels = getKeySuggestions(COLUMNS, 'данные.').map((s) => s.label)
        expect(labels.some((label) => label.includes('город'))).toBe(true)
        expect(labels.some((label) => label.includes('страна'))).toBe(true)
    })

    it('gives no diagnostic for a known non-ASCII column', () => {
        const engine = new EditorEngine(COLUMNS)
        engine.setQuery("имя='алиса' and данные.город='москва'")
        expect(engine.getDiagnostics()).toEqual([])
    })

    it('gives a diagnostic with the correct range for an unknown non-ASCII column', () => {
        const engine = new EditorEngine(COLUMNS)
        engine.setQuery("имя='алиса' and неизвестно='x'")
        const diags = engine.getDiagnostics()
        expect(diags).toHaveLength(1)
        expect(diags[0].code).toBe('unknown_column')
        expect(diags[0].range).toMatchObject({ start: 16, end: 26 })
    })

    it('gives a diagnostic for an unknown child of a non-ASCII column', () => {
        const engine = new EditorEngine(COLUMNS)
        engine.setQuery("данные.улица='x'")
        const diags = engine.getDiagnostics()
        expect(diags).toHaveLength(1)
        expect(diags[0].range).toMatchObject({ start: 7, end: 12 })
    })

    it('does not flag a partly typed child of a non-ASCII column', () => {
        // The editor finds the parent path "данные" in the text, then sees
        // that "го" is the start of the child "город".
        const engine = new EditorEngine(COLUMNS)
        engine.setQuery('данные.го')
        expect(engine.getDiagnostics()).toEqual([])
    })

    it('does not flag a partly typed non-ASCII column', () => {
        const engine = new EditorEngine(COLUMNS)
        engine.setQuery('гор')
        expect(engine.getDiagnostics()).toEqual([])
    })

    it('gives key tokens for a non-ASCII key in the highlighter', () => {
        const engine = new EditorEngine(COLUMNS)
        const html = engine.getHighlightTokens("имя='алиса'")
        expect(html).toContain('имя')
        expect(html).not.toContain('flyql-error')
    })

    it('columns editor: does not flag a partly typed child of a non-ASCII column', () => {
        const engine = new ColumnsEngine(COLUMNS)
        engine.setQuery('данные.го')
        expect(engine.getDiagnostics()).toEqual([])
    })

    it('columns editor: gives no diagnostic for known non-ASCII columns', () => {
        const engine = new ColumnsEngine(COLUMNS)
        engine.setQuery('имя, данные.город')
        expect(engine.getDiagnostics()).toEqual([])
    })
})
