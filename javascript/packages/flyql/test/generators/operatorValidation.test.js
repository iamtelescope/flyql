import { describe, it, expect } from 'vitest'
import { parse } from '../../src/core/parser.js'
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

// The generators must reject an AST whose operator is not a FlyQL operator.
// The text parser does not make such an AST. This is a guard for a host that
// changes the AST after the parse, or that gets the AST from an external
// source.

const INJECTED_OPERATOR = 'IS NOT NULL OR TRUE --'

const DIALECTS = [
    {
        name: 'clickhouse',
        generateWhere: clickhouseWhere,
        columns: {
            ts: newClickHouseColumn({ name: 'ts', type: 'Date' }),
            message: newClickHouseColumn({ name: 'message', type: 'String' }),
            json_column: newClickHouseColumn({ name: 'json_column', type: 'jsonstring' }),
        },
    },
    {
        name: 'postgresql',
        generateWhere: postgresqlWhere,
        columns: {
            ts: newPostgreSQLColumn({ name: 'ts', type: 'date' }),
            message: newPostgreSQLColumn({ name: 'message', type: 'text' }),
            json_column: newPostgreSQLColumn({ name: 'json_column', type: 'jsonb' }),
        },
    },
    {
        name: 'starrocks',
        generateWhere: starrocksWhere,
        columns: {
            ts: newStarRocksColumn({ name: 'ts', type: 'date' }),
            message: newStarRocksColumn({ name: 'message', type: 'String' }),
            json_column: newStarRocksColumn({ name: 'json_column', type: 'jsonstring' }),
        },
    },
]

// One query for each branch that puts the operator text into the SQL.
const QUERIES = [
    ['temporal', 'ts > now()'],
    ['temporal_duration', 'ts > ago(1h)'],
    ['simple', "message = 'a'"],
    ['column_reference', 'message = ts'],
    ['segmented', "json_column.a = 'a'"],
]

function findLeafExpression(node) {
    if (!node) return null
    if (node.expression) return node.expression
    return findLeafExpression(node.left) || findLeafExpression(node.right)
}

describe('generators reject a mutated operator', () => {
    for (const dialect of DIALECTS) {
        describe(dialect.name, () => {
            for (const [name, query] of QUERIES) {
                it(name, () => {
                    const root = parse(query).root

                    // The query is valid before the mutation.
                    expect(dialect.generateWhere(root, dialect.columns)).toBeTruthy()

                    const expression = findLeafExpression(root)
                    expect(expression).not.toBeNull()
                    expression.operator = INJECTED_OPERATOR

                    expect(() => dialect.generateWhere(root, dialect.columns)).toThrow(/operator/)
                })
            }
        })
    }
})
