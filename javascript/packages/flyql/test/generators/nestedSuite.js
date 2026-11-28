// The tests for nested columns. They are the same for each SQL dialect, so
// each dialect calls runNestedSuite from its own test file.

import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { parse } from '../../src/core/parser.js'
import { diagnose } from '../../src/core/validator.js'
import { Type } from '../../src/flyql_type.js'
import { CODE_UNKNOWN_COLUMN } from '../../src/errors_generated.js'
import { expandColumns } from '../../src/generators/nested.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const generatorsDataDir = path.join(__dirname, '..', '..', '..', '..', '..', 'tests-data', 'generators')

// The shared files use JSON keys (`raw_identifier`). The column options of
// JavaScript use camelCase names.
function toDefinition(def) {
    const out = { name: def.name }
    if (def.type !== undefined) out.type = def.type
    if (def.values !== undefined) out.values = def.values
    if (def.raw_identifier !== undefined) out.rawIdentifier = def.raw_identifier
    if (def.display_name !== undefined) out.displayName = def.display_name
    if (def.children !== undefined) out.children = def.children.map(toDefinition)
    return out
}

/**
 * @param {string} dialect - the directory name in tests-data/generators.
 * @param {object} generator - the module of the dialect generator.
 */
export function runNestedSuite(dialect, generator) {
    const { generateWhere, generateSelect, newColumn, Column, toFlyQLSchema } = generator
    const dataDir = path.join(generatorsDataDir, dialect)

    const loadFixture = (filename) => JSON.parse(fs.readFileSync(path.join(dataDir, filename), 'utf-8'))

    // The flat columns, loaded as in the main test file of the dialect.
    function buildFlatColumns() {
        const columns = {}
        for (const [key, col] of Object.entries(loadFixture('columns.json').columns)) {
            const column = newColumn({ name: col.name, type: col.type, values: col.values })
            if (col.raw_identifier) {
                column.withRawIdentifier(col.raw_identifier)
            }
            columns[key] = column
        }
        return columns
    }

    // The flat columns plus the nested columns of nested_columns.json.
    function buildNestedColumns() {
        const columns = buildFlatColumns()
        for (const [key, def] of Object.entries(loadFixture('nested_columns.json').columns)) {
            columns[key] = newColumn(toDefinition(def))
        }
        return columns
    }

    function loadCases(filename) {
        const tests = loadFixture(filename).tests
        if (!Array.isArray(tests) || tests.length === 0) {
            throw new Error(`${dialect}/${filename} has no tests`)
        }
        return tests
    }

    function checkCase(tc, run) {
        if (tc.expected_result === 'error') {
            let error = null
            let sql = null
            try {
                sql = run()
            } catch (e) {
                error = e
            }
            expect(error, `expected an error, got SQL ${JSON.stringify(sql)}`).not.toBeNull()
            expect(tc.expected_error_contains, 'the case must name the error text').toBeTruthy()
            for (const text of [].concat(tc.expected_error_contains)) {
                expect(error.message).toContain(text)
            }
            return
        }
        expect(tc.expected_result).toBe('success')
        expect(run()).toBe(tc.expected_sql)
    }

    describe(`${dialect} nested columns`, () => {
        describe('WHERE (nested.json)', () => {
            const columns = buildNestedColumns()
            for (const tc of loadCases('nested.json')) {
                it(tc.name, () => {
                    checkCase(tc, () => generateWhere(parse(tc.input).root, columns))
                })
            }
        })

        describe('SELECT (select_nested.json)', () => {
            const columns = buildNestedColumns()
            for (const tc of loadCases('select_nested.json')) {
                it(tc.name, () => {
                    checkCase(tc, () => generateSelect(tc.input, columns).sql)
                })
            }
        })

        it('does not change the column map of the caller', () => {
            const columns = buildNestedColumns()
            const before = Object.keys(columns)
            generateWhere(parse("subject.kind = 'user' and subject.owner.id = 1").root, columns)
            generateSelect('subject.kind', columns)
            expect(Object.keys(columns)).toEqual(before)
            expect('subject.kind' in columns).toBe(false)
        })

        it('does not copy a map that has no nested column', () => {
            const flat = buildFlatColumns()
            expect(expandColumns(flat)).toBe(flat)
        })

        it('copies a map that has a nested column', () => {
            const columns = buildNestedColumns()
            const expanded = expandColumns(columns)
            expect(expanded).not.toBe(columns)
            expect(expanded['subject.kind']).toBe(columns.subject.children[0])
            // The intermediate group is in the map too.
            expect(expanded['subject.owner'].children.length).toBe(2)
            expect(expanded['subject.owner.id']).toBeDefined()
        })

        it('lets an explicit dotted entry win over a nested child', () => {
            const columns = buildNestedColumns()
            columns['resource.kind'] = newColumn({
                name: 'kind',
                type: columns.message.rawType(),
                rawIdentifier: 'explicit.kind',
            })
            expect(generateSelect('resource.kind', columns).sql).toBe('explicit.kind')
            const sql = generateWhere(parse("resource.kind = 'x'").root, columns)
            expect(sql.startsWith('explicit.kind ')).toBe(true)
        })

        // JavaScript has no public function for one expression: generateWhere
        // is the only entry. The test makes sure that it does not change the
        // AST of the caller.
        it('does not change the expression of the caller', () => {
            const columns = buildNestedColumns()
            const root = parse('subject.owner.id = 7').root
            const leaves = []
            const collect = (node) => {
                if (!node) return
                if (node.expression) leaves.push(node.expression)
                collect(node.left)
                collect(node.right)
            }
            collect(root)
            expect(leaves.length).toBe(1)
            const key = leaves[0].key
            const first = generateWhere(root, columns)
            expect(leaves[0].key).toBe(key)
            expect(key.segments).toEqual(['subject', 'owner', 'id'])
            expect(key.quotedSegments).toEqual([false, false, false])
            expect(key.isSegmented).toBe(true)
            expect(key.raw).toBe('subject.owner.id')
            // The same AST gives the same SQL again.
            expect(generateWhere(root, columns)).toBe(first)
            expect(first).toContain('o.id')
        })

        it('does not change the expression of the caller for `not <truthy>`', () => {
            const columns = buildNestedColumns()
            const root = parse('not subject.name').root
            const sql = generateWhere(root, columns)
            expect(sql).toContain('coalesce(u.username, g.slug)')
            expect(generateWhere(root, columns)).toBe(sql)
        })

        it('carries the children to the canonical schema', () => {
            const columns = buildNestedColumns()
            const schema = toFlyQLSchema([columns.subject, columns.resource, columns.message])

            const kind = schema.resolve(['subject', 'kind'])
            expect(kind).not.toBeNull()
            expect(kind.type).toBe(Type.String)
            expect(kind.values).toEqual(['user', 'group', 'service_account'])
            const id = schema.resolve(['subject', 'owner', 'id'])
            expect(id).not.toBeNull()
            expect(id.type).toBe(Type.Int)
            expect(schema.resolve(['subject']).isNested).toBe(true)
            expect(schema.resolve(['subject']).type).toBe(Type.Struct)
            expect(schema.resolve(['subject', 'foo']) ?? null).toBeNull()
            expect(schema.resolve(['message'])).not.toBeNull()
            expect(schema.resolve(['message']).isNested).toBe(false)

            const codes = (query) => diagnose(parse(query).root, schema).map((d) => d.code)
            expect(codes("subject.kind = 'user'")).toEqual([])
            expect(codes('subject.owner.id = 1')).toEqual([])
            expect(codes('subject.foo = 1')).toEqual([CODE_UNKNOWN_COLUMN])
        })

        it('accepts a column built directly with child columns', () => {
            const leaf = new Column({
                name: 'kind',
                type: buildFlatColumns().message.rawType(),
                rawIdentifier: 't.kind',
            })
            const group = new Column({ name: 'subject', children: [leaf] })
            expect(group.children).toEqual([leaf])
            expect(group.children[0]).toBe(leaf)
            expect(group.flyqlType()).toBe(Type.Unknown)
            expect(group.rawType()).toBe('')
            const columns = { subject: group }
            expect(generateSelect('subject.kind', columns).sql).toBe('t.kind')
            expect(() => generateSelect('subject', columns)).toThrow('subject has columns of its own: kind')
            expect(() => generateWhere(parse('subject.foo = 1').root, columns)).toThrow('unknown column: subject.foo')
        })

        it('keeps the rules for a flat column', () => {
            const flat = newColumn({ name: 'a', type: buildFlatColumns().message.rawType() })
            expect(flat.children).toBeNull()
            expect(newColumn({ name: 'a', type: flat.rawType(), children: [] }).children).toBeNull()
            // The type is optional only for a group.
            expect(() => newColumn({ name: 'a' })).toThrow("'type' must be a raw-type string")
            expect(() => newColumn({ name: 'a', children: [] })).toThrow("'type' must be a raw-type string")
            expect(() => newColumn({ name: 'a', children: 'x' })).toThrow("'children' must be an array")
        })
    })
}
