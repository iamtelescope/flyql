import { describe, it, expect } from 'vitest'
import { EditorEngine } from '../../src/editor/engine.js'
import { ColumnsEngine } from '../../src/editor/columns-engine.js'
import { findReferencePrefix } from '../../src/editor/parameters.js'
import { ColumnSchema } from '../../src/core/column.js'
import { CharType } from '../../src/core/index.js'
import { tokenize } from '../../src/tokenize.js'
import { highlight } from '../../src/highlight.js'

const COLUMNS = ColumnSchema.fromPlainObject({
    a: { type: 'string', suggest: true },
    b: { type: 'string', suggest: true },
})
const PARAMETERS = ['env', 'env_name', 'host']

function makeEngine(Engine, options = {}) {
    return new Engine(COLUMNS, { parameters: PARAMETERS, ...options })
}

/** Put the cursor at `|`, take the first suggestion and return the new text. */
async function complete(Engine, marked, options) {
    const engine = makeEngine(Engine, options)
    // The last `^` is the cursor: `|` is a part of the grammar.
    const cursor = marked.lastIndexOf('^')
    const text = marked.slice(0, cursor) + marked.slice(cursor + 1)
    engine.setQuery(text)
    engine.setCursorPosition(cursor)
    await engine.updateSuggestions()
    const ctx = engine.context
    const labels = engine.suggestions.map((s) => s.label)
    const first = engine.suggestions[0]
    if (!first) return { labels, engine }
    const range = engine.getInsertRange(ctx, text, first)
    return { labels, engine, first, text: text.slice(0, range.start) + first.insertText + text.slice(range.end) }
}

describe('EditorEngine: parameter completion', () => {
    it.each([
        ['a = $^', 'a = $env'],
        ['a = $h^', 'a = $host'],
        ['a = $H^', 'a = $host'],
        ['a = $h^os', 'a = $host'],
        ['a = ${^', 'a = ${env}'],
        ['a = ${h^', 'a = ${host}'],
        ['a = ${h^}', 'a = ${host}'],
        ['a = $^{host}', 'a = ${env}'],
        ['a in $h^', 'a in $host'],
        ['a in [$h^', 'a in [$host'],
        ['a in [${h^', 'a in [${host}'],
        ['a = ago($h^', 'a = ago($host'],
        ['a|split($h^', 'a|split($host'],
        ['a|split(${h^', 'a|split(${host}'],
        ["a|split('|', $h^", "a|split('|', $host"],
        ["a|split(')', $h^", "a|split(')', $host"],
    ])('%s', async (marked, expected) => {
        expect((await complete(EditorEngine, marked)).text).toBe(expected)
    })

    it('shows the names with the prefix', async () => {
        const { labels, engine } = await complete(EditorEngine, 'a = $en^')
        expect(labels).toEqual(['$env', '$env_name'])
        expect(engine.getStateLabel()).toBe('parameters')
        expect(engine.getFilterPrefix()).toBe('$en')
    })

    it('adds a space only after a parameter that is the whole value', async () => {
        expect((await complete(EditorEngine, 'a = $h^')).first.appendSpace).toBe(true)
        expect((await complete(EditorEngine, 'a in [$h^')).first.appendSpace).toBe(false)
        expect((await complete(EditorEngine, "a = '${h^", { interpolate: true })).first.appendSpace).toBe(false)
    })

    it('has a message when no name matches', async () => {
        const { labels, engine } = await complete(EditorEngine, 'a = $zzz^')
        expect(labels).toEqual([])
        expect(engine.message).toBe('No matching parameters')
    })

    it('has no names when the host gives no list', async () => {
        expect((await complete(EditorEngine, 'a = $^', { parameters: null })).labels).toEqual([])
    })

    it('shows nothing after a finished reference', async () => {
        expect((await complete(EditorEngine, 'a = ${env}^')).labels).toEqual([])
    })
})

describe('EditorEngine: completion in templates', () => {
    const interpolate = { interpolate: true }

    it.each([
        ["a = 'x-${h^", "a = 'x-${host}"],
        ["a = 'x-${h^}-y'", "a = 'x-${host}-y'"],
        ['a = "x-${h^', 'a = "x-${host}'],
        ["a in ['${h^", "a in ['${host}"],
        ["a|split('${h^", "a|split('${host}"],
        ["a|split('${env}|${h^", "a|split('${env}|${host}"],
        ["a = '${host:^", "a = '${host:raw}"],
        ["a = '${host:r^}'", "a = '${host:raw}'"],
        ["a = '${h^:raw}'", "a = '${host:raw}'"],
        ["a = '$$${h^", "a = '$$${host}"],
    ])('%s', async (marked, expected) => {
        expect((await complete(EditorEngine, marked, interpolate)).text).toBe(expected)
    })

    it.each(["a = '$h^", "a = '$${h^"])('%s is text', async (marked) => {
        const { labels } = await complete(EditorEngine, marked, interpolate)
        expect(labels).not.toContain('$host')
    })

    it('does nothing without `interpolate`', async () => {
        expect((await complete(EditorEngine, "a = 'x-${h^")).labels).not.toContain('$host')
        expect((await complete(EditorEngine, "a = '$h^")).labels).not.toContain('$host')
    })

    it('uses the modifiers of the host', async () => {
        const options = { interpolate: true, modifiers: ['csv', 'json'] }
        expect((await complete(EditorEngine, "a = '${host:^", options)).labels).toEqual(['csv', 'json'])
    })
})

describe('ColumnsEngine: parameter completion', () => {
    const interpolate = { interpolate: true }

    it.each([
        ['a|split($h^', 'a|split($host'],
        ['a|split(${h^', 'a|split(${host}'],
        ['a|split(1, $h^', 'a|split(1, $host'],
        ["a|split('x${h^", "a|split('x${host}"],
        ["a|split('${host:^", "a|split('${host:raw}"],
        ['a as c|href($h^', 'a as c|href($host'],
        ["a as c|href('http://${h^", "a as c|href('http://${host}"],
    ])('%s', async (marked, expected) => {
        const options = { ...interpolate, capabilities: { transformers: true, renderers: true } }
        expect((await complete(ColumnsEngine, marked, options)).text).toBe(expected)
    })

    it('does nothing in a string without `interpolate`', async () => {
        const options = { capabilities: { transformers: true } }
        expect((await complete(ColumnsEngine, "a|split('${h^", options)).labels).not.toContain('$host')
    })
})

describe.each([
    ['EditorEngine', EditorEngine, (argument) => `a|split(${argument}) = 1`],
    ['ColumnsEngine', ColumnsEngine, (argument) => `a|split(${argument})`],
])('%s: unknown_parameter', (_, Engine, query) => {
    const codes = (argument, options) => {
        const engine = makeEngine(Engine, { capabilities: { transformers: true }, ...options })
        engine.setQuery(query(argument))
        return engine.getDiagnostics().map((d) => d.code)
    }

    it('reports a name that is not in the list', () => {
        expect(codes('$nope')).toContain('unknown_parameter')
        expect(codes('$host')).not.toContain('unknown_parameter')
    })

    it('reports nothing without a list, and everything with an empty list', () => {
        expect(codes('$nope', { parameters: null })).not.toContain('unknown_parameter')
        expect(codes('$host', { parameters: [] })).toContain('unknown_parameter')
    })

    it('reads templates only with `interpolate`', () => {
        expect(codes("'${nope}'")).not.toContain('unknown_parameter')
        expect(codes("'${nope}'", { interpolate: true })).toContain('unknown_parameter')
    })

    it('uses new options after the setters', () => {
        const engine = makeEngine(Engine, { capabilities: { transformers: true } })
        engine.setQuery(query('$nope'))
        engine.setParameters(['nope'])
        expect(engine.getDiagnostics().map((d) => d.code)).not.toContain('unknown_parameter')
    })
})

describe('EditorEngine: a name at the end of the text', () => {
    const messages = (query) => {
        const engine = makeEngine(EditorEngine)
        engine.setQuery(query)
        return engine.getDiagnostics().map((d) => d.message)
    }

    it('is not reported while it can become a known name', () => {
        expect(messages('a = $ho')).toEqual([])
    })

    it('is not reported after a character outside the BMP', () => {
        expect(messages("a = '😀' and b = $ho")).toEqual([])
    })

    it('is reported when no known name starts with it', () => {
        expect(messages('a = $nope')).toEqual(['unknown parameter: $nope'])
    })

    it('is reported when the text goes on', () => {
        expect(messages("a = $ho and b = 'x'")).toEqual(['unknown parameter: $ho'])
    })
})

describe('values with a dollar sign', () => {
    const schema = ColumnSchema.fromPlainObject({
        a: { type: 'string', suggest: true, autocomplete: true, values: ['US$price'] },
    })
    const accept = async (query, interpolate) => {
        const engine = new EditorEngine(schema, { interpolate })
        engine.setQuery(query)
        engine.setCursorPosition(query.length)
        await engine.updateSuggestions()
        return engine.suggestions.map((s) => s.insertText)
    }

    it('are escaped only with `interpolate`', async () => {
        expect(await accept("a = '", true)).toEqual(["US$$price'"])
        expect(await accept("a = 'US$$p", true)).toEqual(["US$$price'"])
        expect(await accept("a = '", false)).toEqual(["US$price'"])
    })
})

describe.each([
    ['EditorEngine', EditorEngine],
    ['ColumnsEngine', ColumnsEngine],
])('%s: setReferenceOptions', (_, Engine) => {
    it('says if the contents changed', () => {
        const engine = new Engine(COLUMNS, { parameters: ['env'] })
        expect(engine.setReferenceOptions({ parameters: ['env'], interpolate: false, modifiers: null })).toBe(false)
        expect(engine.setReferenceOptions({ parameters: ['host'] })).toBe(true)
        expect(engine.setReferenceOptions({ parameters: [] })).toBe(true)
        expect(engine.setReferenceOptions({ parameters: null })).toBe(true)
        expect(engine.setReferenceOptions({ parameters: null, interpolate: true })).toBe(true)
        expect(engine.setReferenceOptions({ parameters: null, interpolate: true })).toBe(false)
    })
})

describe('a long run of dollar signs', () => {
    it('takes linear time', () => {
        const start = Date.now()
        findReferencePrefix('$'.repeat(200000) + '-', { quoted: true, interpolate: true })
        expect(Date.now() - start).toBeLessThan(500)
    })
})

describe('EditorEngine: query status', () => {
    it.each([
        ['a = $x', true],
        ['a = ${x}', true],
        ['a in $x', true],
        ['a = $', false],
        ['a = ${x', false],
    ])('%s', (query, valid) => {
        const engine = makeEngine(EditorEngine)
        engine.setQuery(query)
        expect(engine.getQueryStatus().valid).toBe(valid)
    })
})

describe('highlight of templates', () => {
    const PARAMETER = '<span class="flyql-parameter">${env}</span>'

    it('splits a string token at code point offsets', () => {
        const tokens = tokenize("a = '😀${env}x'", { interpolate: true })
        expect(tokens.map((t) => [t.text, t.type, t.start, t.end]).slice(-3)).toEqual([
            ["'😀", CharType.STRING, 4, 6],
            ['${env}', CharType.PARAMETER, 6, 12],
            ["x'", CharType.STRING, 12, 14],
        ])
    })

    it('keeps the text and does not split without the option', () => {
        const query = "a = '${env}-$${env}' and b in ['${env:raw}']"
        for (const interpolate of [false, true]) {
            expect(
                tokenize(query, { interpolate })
                    .map((t) => t.text)
                    .join(''),
            ).toBe(query)
        }
        expect(tokenize(query).some((t) => t.type === CharType.PARAMETER)).toBe(false)
        expect(tokenize(query, { interpolate: true }).filter((t) => t.type === CharType.PARAMETER)).toHaveLength(2)
    })

    it('is available in highlight() and in the two engines', () => {
        expect(highlight("a = '${env}'", { interpolate: true })).toContain(PARAMETER)
        expect(highlight("a = '${env}'")).not.toContain(PARAMETER)
        expect(highlight("a|split('${env}')", { mode: 'columns', interpolate: true })).toContain(PARAMETER)

        const editor = makeEngine(EditorEngine, { interpolate: true })
        expect(editor.getHighlightTokens("a = '${env}'")).toContain(PARAMETER)
        const columns = makeEngine(ColumnsEngine, { interpolate: true, capabilities: { transformers: true } })
        expect(columns.getHighlightTokens("a|split('😀${env}')")).toContain(PARAMETER)
        expect(columns.getHighlightTokens('a|split(${env})')).toContain(PARAMETER)
    })
})
