import { describe, it, expect } from 'vitest'
import { parse } from '../../src/core/parser.js'
import { Duration } from '../../src/core/expression.js'
import {
    generateWhere as clickhouseWhere,
    newColumn as newClickHouseColumn,
} from '../../src/generators/clickhouse/index.js'
import {
    generateWhere as postgresqlWhere,
    newColumn as newPostgreSQLColumn,
} from '../../src/generators/postgresql/index.js'
import {
    generateWhere as starrocksWhere,
    newColumn as newStarRocksColumn,
} from '../../src/generators/starrocks/index.js'

// The generators must reject a Duration that is not an integer and a unit.
// The text parser and the Duration constructor do not make such an object.
// This is a guard for a host that changes the object after its construction,
// or that gets the AST from an external source.

const DIALECTS = [
    {
        name: 'clickhouse',
        generateWhere: clickhouseWhere,
        columns: { ts: newClickHouseColumn({ name: 'ts', type: 'DateTime' }) },
    },
    {
        name: 'postgresql',
        generateWhere: postgresqlWhere,
        columns: { ts: newPostgreSQLColumn({ name: 'ts', type: 'timestamp' }) },
    },
    {
        name: 'starrocks',
        generateWhere: starrocksWhere,
        columns: { ts: newStarRocksColumn({ name: 'ts', type: 'datetime' }) },
    },
]

const MUTATIONS = [
    ['value_sql_text', 'value', '0 SECOND) OR TRUE --'],
    ['value_sql_text_quote', 'value', "0 seconds') OR TRUE --"],
    ['value_digit_string', 'value', '5'],
    ['value_float', 'value', 1.5],
    ['value_nan', 'value', NaN],
    ['value_above_limit', 'value', 1000000000],
    ['unit_sql_text', 'unit', 'SECOND) OR TRUE --'],
    ['unit_unknown', 'unit', 'y'],
    ['unit_prototype_name', 'unit', 'constructor'],
]

function findLeafExpression(node) {
    if (!node) return null
    if (node.expression) return node.expression
    return findLeafExpression(node.left) || findLeafExpression(node.right)
}

describe('generators reject a mutated duration', () => {
    for (const dialect of DIALECTS) {
        describe(dialect.name, () => {
            for (const [name, field, badValue] of MUTATIONS) {
                it(name, () => {
                    const root = parse('ts > ago(1h)').root

                    // The query is valid before the mutation.
                    expect(dialect.generateWhere(root, dialect.columns)).toBeTruthy()

                    const duration = findLeafExpression(root).value.durationArgs[0]
                    duration[field] = badValue

                    expect(() => dialect.generateWhere(root, dialect.columns)).toThrow(/invalid duration/)
                })
            }
        })
    }
})

// A duration is at most 999,999,999 seconds, also in total for one ago()
// call. A longer one is outside the date range of a database. See the
// security audit recheck of 2026-12-07 (F10).
const TOO_LONG = [
    ['max_weeks', 999999999, 'w'],
    ['max_days', 999999999, 'd'],
    ['max_hours', 999999999, 'h'],
    ['weeks_above_limit', 1654, 'w'],
    ['negative_weeks_above_limit', -1654, 'w'],
]

describe('generators reject a duration above the seconds limit', () => {
    for (const dialect of DIALECTS) {
        describe(dialect.name, () => {
            for (const [name, value, unit] of TOO_LONG) {
                it(name, () => {
                    const root = parse('ts > ago(1h)').root
                    const duration = findLeafExpression(root).value.durationArgs[0]
                    duration.value = value
                    duration.unit = unit

                    expect(() => dialect.generateWhere(root, dialect.columns)).toThrow(/too large/)
                })
            }

            it('total_above_limit', () => {
                const root = parse('ts > ago(1653w3d)').root
                expect(dialect.generateWhere(root, dialect.columns)).toBeTruthy()

                findLeafExpression(root).value.durationArgs.push(new Duration(1, 'd'))

                expect(() => dialect.generateWhere(root, dialect.columns)).toThrow(/too large/)
            })

            it('total_at_limit', () => {
                const root = parse('ts > ago(1653w3d1h46m39s)').root
                expect(dialect.generateWhere(root, dialect.columns)).toBeTruthy()
            })
        })
    }
})
