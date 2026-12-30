import { expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { ColumnRef, Unset, bindParams, parse } from '../../src/index.js'
import * as clickhouse from '../../src/generators/clickhouse/index.js'
import * as postgresql from '../../src/generators/postgresql/index.js'
import * as starrocks from '../../src/generators/starrocks/index.js'

export const DIR = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    '..',
    '..',
    '..',
    '..',
    'tests-data',
    'params',
)

/** Change the marker texts of the fixtures to Unset and ColumnRef. */
export function withMarkers(value) {
    if (value === '__flyql_unset__') return Unset
    if (Array.isArray(value)) return value.map(withMarkers)
    if (value === null || typeof value !== 'object') return value
    if ('$columnref' in value) return new ColumnRef(value.$columnref)
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withMarkers(item)]))
}

export function loadCases(name) {
    return JSON.parse(fs.readFileSync(path.join(DIR, `${name}.json`), 'utf-8')).tests
}

export function firstExpression(node) {
    if (!node) return null
    return node.expression || firstExpression(node.left) || firstExpression(node.right)
}

/** Bind the case. Returns the first expression, or null for an error case. */
export function bindCase(testCase, options) {
    const root = parse(testCase.input).root
    const params = withMarkers(testCase.params)
    if (testCase.expected_result === 'error') {
        expect(() => bindParams(root, params, options)).toThrow(testCase.expected_error_contains)
        return null
    }
    bindParams(root, params, options)
    return firstExpression(root)
}

const dialect = (name, module, text, int) => {
    const columns = {
        host: module.newColumn({ name: 'host', type: text }),
        tags: module.newColumn({ name: 'tags', type: text }),
        code: module.newColumn({ name: 'code', type: int }),
    }
    return { name, where: (root) => module.generateWhere(root, columns) }
}

export const DIALECTS = [
    dialect('clickhouse', clickhouse, 'String', 'Int64'),
    dialect('postgresql', postgresql, 'text', 'bigint'),
    dialect('starrocks', starrocks, 'STRING', 'BIGINT'),
]
