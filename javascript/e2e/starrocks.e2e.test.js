import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { parse } from 'flyql/core'
import { bindCase } from './case_params.js'
import { generateWhere, generateSelect, newColumn } from 'flyql/generators/starrocks'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const testDataDir = path.join(__dirname, '..', '..', 'tests-data', 'e2e')

const SR_HOST = process.env.STARROCKS_HOST || 'localhost'
const SR_HTTP_PORT = process.env.STARROCKS_HTTP_PORT || '18030'
const SR_USER = process.env.STARROCKS_USER || 'root'
const SR_PASS = process.env.STARROCKS_PASSWORD || ''
const REPORT_PATH = process.env.E2E_REPORT_JSON || ''

const reportResults = []

async function srQuery(sql) {
    const credentials = Buffer.from(`${SR_USER}:${SR_PASS}`).toString('base64')
    const url = `http://${SR_HOST}:${SR_HTTP_PORT}/api/v1/catalogs/default_catalog/databases/flyql_test/sql`
    const response = await fetch(url, {
        method: 'POST',
        // StarRocks closes the connection after an error response, although it
        // reports keep-alive. Without `Connection: close`, fetch uses the dead
        // connection again and the next request fails with "fetch failed".
        headers: { 'Content-Type': 'application/json', Authorization: `Basic ${credentials}`, Connection: 'close' },
        body: JSON.stringify({ query: `${sql};` }),
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`StarRocks HTTP error ${response.status}: ${text}`)

    const lines = text.trim().split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l))
    let colNames = []
    const rows = []
    for (const obj of lines) {
        if (obj.meta) colNames = obj.meta.map((m, i) => m.name || `col${i}`)
        else if (obj.data) {
            const row = {}
            colNames.forEach((n, i) => { row[n] = obj.data[i] })
            rows.push(row)
        }
    }
    return rows
}

function loadJSON(filepath) {
    return JSON.parse(fs.readFileSync(filepath, 'utf-8'))
}

function buildColumns() {
    const colData = loadJSON(path.join(testDataDir, 'starrocks', 'columns.json'))
    const columns = {}
    for (const [key, col] of Object.entries(colData.columns)) {
        columns[key] = newColumn({ name: col.name, type: col.type, values: col.values })
    }
    return columns
}

// The shared files use JSON keys (`raw_identifier`). The column options of
// JavaScript use camelCase names.
function toColumnDefinition(def) {
    const out = { name: def.name }
    if (def.type !== undefined) out.type = def.type
    if (def.values !== undefined) out.values = def.values
    if (def.raw_identifier !== undefined) out.rawIdentifier = def.raw_identifier
    if (def.children !== undefined) out.children = def.children.map(toColumnDefinition)
    return out
}

// The columns of the main WHERE test: the flat columns plus the nested
// columns. The other tests do not get the nested columns.
function buildWhereColumns() {
    const columns = buildColumns()
    const colData = loadJSON(path.join(testDataDir, 'starrocks', 'nested_columns.json'))
    for (const [key, def] of Object.entries(colData.columns)) {
        columns[key] = newColumn(toColumnDefinition(def))
    }
    return columns
}

// The WHERE cases for nested columns. They need the columns of
// nested_columns.json: see buildWhereColumns.
function loadNestedTestCases() {
    const tests = loadJSON(path.join(testDataDir, 'nested_test_cases.json')).tests
    if (!Array.isArray(tests) || tests.length === 0) {
        throw new Error('nested_test_cases.json has no tests')
    }
    return tests
}

function buildJoinColumns() {
    const colData = loadJSON(path.join(testDataDir, 'starrocks', 'join_columns.json'))
    const columns = {}
    for (const [key, col] of Object.entries(colData.columns)) {
        const column = newColumn({ name: col.name, type: col.type, values: col.values })
        if (col.raw_identifier) {
            column.withRawIdentifier(col.raw_identifier)
        }
        columns[key] = column
    }
    return columns
}

describe('StarRocks E2E', () => {
    let columns
    let whereColumns
    let joinColumns
    let srAvailable = false

    beforeAll(async () => {
        columns = buildColumns()
        whereColumns = buildWhereColumns()
        joinColumns = buildJoinColumns()
        try {
            const rows = await srQuery('SELECT 1 AS ok')
            srAvailable = rows.length > 0 && Number(rows[0].ok) === 1
        } catch { srAvailable = false }
    })

    afterAll(() => {
        if (REPORT_PATH && reportResults.length > 0) {
            try {
                let existing = { language: 'javascript', results: [] }
                if (fs.existsSync(REPORT_PATH)) {
                    try { existing = JSON.parse(fs.readFileSync(REPORT_PATH, 'utf-8')) } catch {}
                }
                existing.results = [...(existing.results || []), ...reportResults]
                fs.writeFileSync(REPORT_PATH, JSON.stringify(existing, null, 2))
            } catch (e) {
                console.error(`warn: could not write e2e report: ${e.message}`)
            }
        }
    })

    describe('WHERE clause parity', () => {
        it.each(
            [...loadJSON(path.join(testDataDir, 'test_cases.json')).tests, ...loadNestedTestCases()]
                .filter((tc) => tc.databases.includes('starrocks'))
                .map((tc) => [tc.name, tc.flyql, tc.expected_ids, tc.params]),
        )('%s: %s', async (name, flyql, expectedIds, params) => {
            const result = { kind: 'where', database: 'starrocks', name, flyql, sql: '', expected_ids: expectedIds, returned_ids: [], passed: false, error: '' }
            if (!srAvailable) { result.error = 'StarRocks not available'; reportResults.push(result); return }
            try {
                const parsed = parse(flyql)
                if (parsed.error) { result.error = `parse: ${parsed.error}`; reportResults.push(result); expect.fail(result.error); return }
                bindCase(parsed.root, params)
                const sqlWhere = generateWhere(parsed.root, whereColumns)
                result.sql = sqlWhere
                const rows = await srQuery(`SELECT id FROM flyql_e2e_test WHERE ${sqlWhere} ORDER BY id`)
                const returnedIds = rows.map((r) => Number(r.id))
                result.returned_ids = returnedIds
                result.passed = JSON.stringify([...returnedIds].sort()) === JSON.stringify([...expectedIds].sort())
                reportResults.push(result)
                expect(returnedIds.sort()).toEqual([...expectedIds].sort())
            } catch (e) { result.error = e.message; reportResults.push(result); throw e }
        })
    })

    // The database must reject the generated SQL. A query that succeeds is a
    // failure: it means that the input was read as SQL.
    describe('WHERE clause rejected by the database', () => {
        it.each(
            loadJSON(path.join(testDataDir, 'error_test_cases.json'))
                .tests.filter((tc) => tc.databases.includes('starrocks'))
                .map((tc) => [tc.name, tc.flyql, tc.expected_error_contains]),
        )('%s: %s', async (name, flyql, expectedError) => {
            const result = { kind: 'where_error', database: 'starrocks', name, flyql, sql: '', expected_error: expectedError, database_error: '', returned_ids: [], passed: false, error: '' }
            if (!srAvailable) { result.error = 'StarRocks not available'; reportResults.push(result); return }
            let sqlWhere
            try {
                const parsed = parse(flyql)
                if (parsed.error) throw new Error(`parse: ${parsed.error}`)
                sqlWhere = generateWhere(parsed.root, columns)
                result.sql = sqlWhere
            } catch (e) { result.error = `generate SQL: ${e.message}`; reportResults.push(result); throw e }

            let rows = null
            try {
                rows = await srQuery(`SELECT id FROM flyql_e2e_test WHERE ${sqlWhere} ORDER BY id`)
            } catch (e) { result.database_error = e.message }

            if (rows !== null) {
                result.returned_ids = rows.map((r) => Number(r.id))
                result.error = `query succeeded and returned ids [${result.returned_ids}], expected a database error with '${expectedError}'`
                reportResults.push(result)
                expect.fail(result.error)
            }
            result.passed = result.database_error.toLowerCase().includes(expectedError.toLowerCase())
            if (!result.passed) result.error = `database error does not contain '${expectedError}': ${result.database_error}`
            reportResults.push(result)
            expect(result.database_error.toLowerCase()).toContain(expectedError.toLowerCase())
        })
    })

    describe('JOIN WHERE clause parity', () => {
        it.each(
            loadJSON(path.join(testDataDir, 'join_test_cases.json'))
                .tests.filter((tc) => tc.databases.includes('starrocks'))
                .map((tc) => [tc.name, tc.flyql, tc.expected_ids]),
        )('%s: %s', async (name, flyql, expectedIds) => {
            const result = { kind: 'where', database: 'starrocks', name, flyql, sql: '', expected_ids: expectedIds, returned_ids: [], passed: false, error: '' }
            if (!srAvailable) { result.error = 'StarRocks not available'; reportResults.push(result); return }
            try {
                const parsed = parse(flyql)
                if (parsed.error) { result.error = `parse: ${parsed.error}`; reportResults.push(result); expect.fail(result.error); return }
                const sqlWhere = generateWhere(parsed.root, joinColumns)
                result.sql = sqlWhere
                const rows = await srQuery(`SELECT t.id FROM flyql_e2e_test t INNER JOIN flyql_e2e_related r ON t.id = r.test_id WHERE ${sqlWhere} ORDER BY t.id`)
                const returnedIds = rows.map((r) => Number(r.id))
                result.returned_ids = returnedIds
                result.passed = JSON.stringify([...returnedIds].sort()) === JSON.stringify([...expectedIds].sort())
                reportResults.push(result)
                expect(returnedIds.sort()).toEqual([...expectedIds].sort())
            } catch (e) { result.error = e.message; reportResults.push(result); throw e }
        })
    })

    describe('SELECT clause parity', () => {
        const selectTests = loadJSON(path.join(testDataDir, 'starrocks', 'select_test_cases.json')).tests
        it.each(selectTests.map((tc) => [tc.name, tc.select_columns, tc.expected_rows]))('%s', async (name, selectColumns, expectedRows) => {
            const result = { kind: 'select', database: 'starrocks', name, select_columns: selectColumns, sql: '', expected_rows: expectedRows, returned_rows: [], passed: false, error: '' }
            if (!srAvailable) { result.error = 'StarRocks not available'; reportResults.push(result); return }
            try {
                const selectResult = generateSelect(selectColumns, columns)
                result.sql = selectResult.sql
                const rows = await srQuery(`SELECT ${selectResult.sql} FROM flyql_e2e_test ORDER BY id`)
                const returnedRows = rows.map((r) => Object.values(r).map((v) => {
                    const s = String(v)
                    if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1)
                    return s
                }))
                result.returned_rows = returnedRows
                result.passed = JSON.stringify(returnedRows) === JSON.stringify(expectedRows)
                reportResults.push(result)
                expect(returnedRows).toEqual(expectedRows)
            } catch (e) { result.error = e.message; reportResults.push(result); throw e }
        })
    })

    describe('JOIN SELECT clause', () => {
        const joinSelectTests = loadJSON(path.join(testDataDir, 'starrocks', 'join_select_test_cases.json')).tests
        it.each(joinSelectTests.map((tc) => [tc.name, tc.select_columns, tc.expected_rows]))('%s', async (name, selectColumns, expectedRows) => {
            const result = { kind: 'select', database: 'starrocks', name, select_columns: selectColumns, sql: '', expected_rows: expectedRows, returned_rows: [], passed: false, error: '' }
            if (!srAvailable) { result.error = 'StarRocks not available'; reportResults.push(result); return }
            try {
                const selectResult = generateSelect(selectColumns, joinColumns)
                result.sql = selectResult.sql
                const rows = await srQuery(`SELECT ${selectResult.sql} FROM flyql_e2e_test t INNER JOIN flyql_e2e_related r ON t.id = r.test_id ORDER BY t.id`)
                const returnedRows = rows.map((r) => Object.values(r).map((v) => {
                    const s = String(v)
                    if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) return s.slice(1, -1)
                    return s
                }))
                result.returned_rows = returnedRows
                result.passed = JSON.stringify(returnedRows) === JSON.stringify(expectedRows)
                reportResults.push(result)
                expect(returnedRows).toEqual(expectedRows)
            } catch (e) { result.error = e.message; reportResults.push(result); throw e }
        })
    })
})
