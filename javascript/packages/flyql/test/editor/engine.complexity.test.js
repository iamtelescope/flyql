import { describe, it, expect } from 'vitest'
import { EditorEngine } from '../../src/editor/engine.js'
import { Column, ColumnSchema } from '../../src/core/index.js'
import { Type } from '../../src/index.js'

function makeEngine() {
    const schema = ColumnSchema.fromColumns([new Column('n', Type.Int, { matchName: 'n' })])
    return new EditorEngine(schema)
}

describe('EditorEngine — query complexity', () => {
    it('a query with too many conditions gets a syntax diagnostic', () => {
        const engine = makeEngine()
        engine.setQuery(Array(4000).fill('n=1').join(' or ') + ' or SECRET=1')
        const diags = engine.getDiagnostics({ includeEof: true })
        expect(diags).toHaveLength(1)
        expect(diags[0].severity).toBe('error')
        expect(diags[0].code).toBe('syntax')
        expect(diags[0].message).toBe('maximum number of conditions exceeded (512)')
    })

    it('a query at the limit is checked against the schema', () => {
        const engine = makeEngine()
        engine.setQuery(Array(511).fill('n=1').join(' or ') + ' or SECRET=1')
        const diags = engine.getDiagnostics({ includeEof: true })
        expect(diags.map((d) => d.code)).toEqual(['unknown_column'])
    })

    it('a failure of the check is reported and is not an empty result', () => {
        const engine = makeEngine()
        engine.registry = {
            names: () => [],
            get: () => {
                throw new Error('boom')
            },
        }
        engine.setQuery("n|upper='x' and n=1")
        const diags = engine.getDiagnostics({ includeEof: true })
        expect(diags).toHaveLength(1)
        expect(diags[0].severity).toBe('error')
        expect(diags[0].code).toBe('invalid_ast')
        expect(diags[0].message).toBe('the query cannot be checked: boom')
    })
})
