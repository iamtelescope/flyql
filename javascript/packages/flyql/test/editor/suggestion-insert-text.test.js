import { describe, it, expect } from 'vitest'
import {
    formatSegmentInsertText,
    formatColumnInsertText,
    getKeySuggestions,
    getKeyDiscoverySuggestions,
} from '../../src/editor/suggestions.js'
import { ColumnsEngine } from '../../src/editor/columns-engine.js'
import { ColumnSchema, parse } from '../../src/core/index.js'
import { parseKey } from '../../src/index.js'

// A name from data or from the schema must not become query syntax when the
// editor inserts it.
const HOSTILE_NAMES = ['x="x" or active', 'x, name as stolen', 'a b', "it's", 'a.b', 'or', 'x|upper', 'x)']

function countConditions(node) {
    if (!node) return 0
    return (node.expression ? 1 : 0) + countConditions(node.left) + countConditions(node.right)
}

describe('formatSegmentInsertText', () => {
    it.each(['method', 'content_type', 'user-id', 'k8s:pod/name', 'имя', '名前'])('keeps the name %s', (name) => {
        expect(formatSegmentInsertText(name)).toBe(name)
        expect(parseKey(name).segments).toEqual([name])
    })

    it.each(HOSTILE_NAMES)('quotes the name %s', (name) => {
        const text = formatSegmentInsertText(name)
        expect(text.startsWith("'")).toBe(true)
        expect(parseKey('data.' + text).segments).toEqual(['data', name])
    })
})

describe('formatColumnInsertText', () => {
    it('keeps a dotted column name', () => {
        expect(formatColumnInsertText('u.name')).toBe('u.name')
    })

    it('quotes each part that needs quotes', () => {
        expect(formatColumnInsertText('u.first name')).toBe("u.'first name'")
    })
})

describe('discovered key suggestions', () => {
    const schema = ColumnSchema.fromPlainObject({ request: { type: 'json', suggest: true } })

    it.each(HOSTILE_NAMES)('the insert text for the key %s is one key', async (name) => {
        const discovery = async () => [{ name, type: 'string' }]
        const result = await getKeyDiscoverySuggestions(schema, 'request.', discovery, {}, () => {})
        expect(result).toHaveLength(1)
        expect(result[0].label).toBe('request.' + name)

        const root = parse(result[0].insertText + '=1').root
        expect(countConditions(root)).toBe(1)
        expect(parseKey(result[0].insertText).segments).toEqual(['request', name])
    })

    it('a key with children gets quotes before the dot', async () => {
        const discovery = async () => [{ name: 'a b', type: 'json', hasChildren: true }]
        const result = await getKeyDiscoverySuggestions(schema, 'request.', discovery, {}, () => {})
        expect(result[0].insertText).toBe("request.'a b'.")
    })
})

describe('static column suggestions', () => {
    const schema = ColumnSchema.fromPlainObject({
        'x="x" or active': { type: 'string', suggest: true },
        'my data': {
            type: 'json',
            suggest: true,
            children: {
                'x, name as stolen': { type: 'string', suggest: true },
                plain: { type: 'string', suggest: true },
            },
        },
    })

    it('a root column name with query syntax gets quotes', () => {
        const item = getKeySuggestions(schema, 'x').find((s) => s.label === 'x="x" or active')
        expect(item.insertText).toBe('\'x="x" or active\'')
        expect(countConditions(parse(item.insertText + '=1').root)).toBe(1)
    })

    it('a child name and its parent path get quotes', () => {
        const items = getKeySuggestions(schema, 'my data.')
        const hostile = items.find((s) => s.label === 'my data.x, name as stolen')
        expect(hostile.insertText).toBe("'my data'.'x, name as stolen'")
        expect(parseKey(hostile.insertText).segments).toEqual(['my data', 'x, name as stolen'])
        const plain = items.find((s) => s.label === 'my data.plain')
        expect(plain.insertText).toBe("'my data'.plain")
    })

    it('the columns editor quotes a root column name', async () => {
        const engine = new ColumnsEngine(schema)
        engine.setQuery('')
        engine.setCursorPosition(0)
        await engine.updateSuggestions()
        const item = engine.suggestions.find((s) => s.label === 'x="x" or active')
        expect(item.insertText).toBe('\'x="x" or active\'')
    })
})
