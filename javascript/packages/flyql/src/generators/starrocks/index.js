import { Operator, BoolOperator, VALID_KEY_VALUE_OPERATORS, VALID_BOOL_OPERATORS } from '../../core/constants.js'
import { Type } from '../../flyql_type.js'
import { LiteralKind } from '../../literal/literal_kind.js'
import { FunctionCall, Parameter, validateDurations, valueColumnNames } from '../../core/expression.js'
import { FlyqlError } from '../../core/exceptions.js'
import { codePointLength, parseColumnName, parseKey } from '../../core/key.js'
import { parse as parseColumns } from '../../columns/index.js'
import { validateOperation, validateInListTypes } from './helpers.js'
import {
    applyTransformerSQL,
    falsyChainValueSQL,
    falsySQL,
    getTransformerInputType,
    getTransformerOutputType,
    truthySQL,
    truthyValueSQL,
    validateTransformerChain,
    refuseUnboundArguments,
    TransformerBudget,
} from '../transformerHelpers.js'
import { wrapChild } from '../paren.js'
import { parseArrayIndex } from '../arrayIndex.js'
import {
    assertNotGroup,
    expandColumns,
    getColumn,
    longestPrefix,
    hasChildren,
    resolveNestedKey,
    toFlyQLColumn,
} from '../nested.js'
import { defaultRegistry } from '../../transformers/index.js'
import { Column, newColumn, normalizeStarRocksType } from './column.js'
import { Column as FCol, ColumnSchema } from '../../core/column.js'

export { Column, newColumn, normalizeStarRocksType }

/** Bridge dialect Columns to canonical flyql.ColumnSchema. Tech Decision #13. */
export function toFlyQLSchema(cols) {
    // No prototype: a column can have the name `__proto__`.
    const m = Object.create(null)
    for (const c of cols) {
        if (c == null) continue
        if (hasChildren(c)) {
            m[c.name] = toFlyQLColumn(c)
            continue
        }
        m[c.name] = new FCol(c.name, c.flyqlType(), { matchName: c.matchName, values: c.values })
    }
    return new ColumnSchema(m)
}

const boolOpToSQL = {
    [BoolOperator.AND]: 'AND',
    [BoolOperator.OR]: 'OR',
}

const operatorToStarRocksOperator = {
    [Operator.EQUALS]: '=',
    [Operator.NOT_EQUALS]: '!=',
    [Operator.REGEX]: 'regexp',
    [Operator.NOT_REGEX]: 'regexp',
    [Operator.GREATER_THAN]: '>',
    [Operator.LOWER_THAN]: '<',
    [Operator.GREATER_OR_EQUALS_THAN]: '>=',
    [Operator.LOWER_OR_EQUALS_THAN]: '<=',
}

function getIdentifier(column) {
    if (column.rawIdentifier) {
        return column.rawIdentifier
    }
    const escaped = column.name.replace(/`/g, '``')
    return `\`${escaped}\``
}

function quoteAlias(alias) {
    const escaped = alias.replace(/`/g, '``')
    return '`' + escaped + '`'
}

/**
 * Quote one StarRocks identifier. Embedded backticks are doubled, so the
 * name cannot close the quoted identifier.
 */
export function quoteIdentifier(name) {
    return '`' + String(name).replace(/`/g, '``') + '`'
}

/**
 * Quote each STRUCT field of a key path and join them with dots. The path
 * segments come from the query text (a quoted segment can hold any
 * character), so each segment must be quoted separately.
 */
function quoteStructPath(path) {
    return path.map(quoteIdentifier).join('.')
}

const jsonKeyPattern = /^[a-zA-Z_][.a-zA-Z0-9_-]*$/

// BEL, VT and FF have no entry: an escape that StarRocks does not know would
// lose its backslash. These characters go into the literal as is.
const escapeCharsMap = {
    '\b': '\\b',
    '\r': '\\r',
    '\n': '\\n',
    '\t': '\\t',
    '\0': '\\0',
    '\\': '\\\\',
    "'": "\\'",
}

function validateJSONPathPart(part) {
    if (!part) throw new Error('Invalid JSON path part')
    if (!jsonKeyPattern.test(part)) throw new Error('Invalid JSON path part')
}

function escapeLikeParam(value) {
    const str = String(value)
    let likeEscaped = ''
    for (let i = 0; i < str.length; i++) {
        const c = str[i]
        if (c === '\\') {
            const next = str[i + 1]
            if (next === '%' || next === '_') {
                likeEscaped += c + next
                i++
            } else {
                likeEscaped += '\\\\'
            }
        } else {
            likeEscaped += c
        }
    }
    return escapeParam(likeEscaped)
}

export function escapeParam(item) {
    if (item === null || item === undefined) return 'NULL'
    if (typeof item === 'string') {
        let result = "'"
        for (const c of item) {
            result += escapeCharsMap[c] !== undefined ? escapeCharsMap[c] : c
        }
        return result + "'"
    }
    if (typeof item === 'boolean') return item ? 'true' : 'false'
    if (typeof item === 'bigint') return String(item)
    if (typeof item === 'number') {
        if (!Number.isFinite(item)) throw new Error(`unsupported numeric value: ${item}`)
        return String(item)
    }
    throw new Error(`unsupported type for escapeParam: ${typeof item}`)
}

export function quoteJsonPathPart(part) {
    // The quoted form of a StarRocks JSON path has no escape for a double
    // quote, so the quote would end the key and change the path.
    if (part.includes('"')) throw new Error('Invalid JSON path part')
    let result = '\'"'
    for (const c of part) {
        result += escapeCharsMap[c] !== undefined ? escapeCharsMap[c] : c
    }
    return result + '"\''
}

const durationUnitMap = {
    s: 'SECOND',
    m: 'MINUTE',
    h: 'HOUR',
    d: 'DAY',
}

function functionCallToSQL(fc, tz) {
    switch (fc.name) {
        case 'now':
            return 'NOW()'
        case 'today': {
            const timezone = fc.timezone || tz || 'UTC'
            return `DATE(CONVERT_TZ(NOW(), 'UTC', ${escapeParam(timezone)}))`
        }
        case 'startOf': {
            const timezone = fc.timezone || tz || 'UTC'
            const escapedTz = escapeParam(timezone)
            switch (fc.unit) {
                case 'day':
                    return `DATE_FORMAT(CONVERT_TZ(NOW(), 'UTC', ${escapedTz}), '%Y-%m-%d 00:00:00')`
                case 'week':
                    return `DATE_TRUNC('WEEK', CONVERT_TZ(NOW(), 'UTC', ${escapedTz}))`
                case 'month':
                    return `DATE_TRUNC('MONTH', CONVERT_TZ(NOW(), 'UTC', ${escapedTz}))`
                default:
                    throw new Error(`unsupported startOf unit: ${fc.unit}`)
            }
        }
        case 'ago': {
            if (!fc.durationArgs || fc.durationArgs.length === 0) {
                throw new Error('ago() requires at least one duration argument')
            }
            const intervals = []
            // The objects can change after their construction.
            validateDurations(fc.durationArgs)
            for (const dur of fc.durationArgs) {
                let value = dur.value
                let unit = dur.unit
                if (unit === 'w') {
                    value = value * 7
                    unit = 'd'
                }
                const sqlUnit = durationUnitMap[unit]
                if (!sqlUnit) {
                    throw new Error(`unsupported duration unit: ${unit}`)
                }
                intervals.push(`INTERVAL ${value} ${sqlUnit}`)
            }
            return `(NOW() - ${intervals.join(' - ')})`
        }
        default:
            throw new Error(`unsupported function: ${fc.name}`)
    }
}

function expressionToSQLSimple(expr, columns, registry = null, options = {}) {
    const columnName = expr.key.segments[0]
    const column = getColumn(columns, columnName)
    if (!column) throw new Error(`unknown column: ${columnName}`)

    if (expr.valueType === LiteralKind.FUNCTION) {
        if (expr.key.isSegmented) {
            throw new Error('temporal functions are not supported with segmented keys')
        }
        if (column.flyqlType() && column.flyqlType() !== Type.Date) {
            throw new Error(
                `temporal function '${expr.value.name}' is not valid for column '${columnName}' of type '${column.flyqlType()}'`,
            )
        }
        const fc = expr.value
        const sqlValue = functionCallToSQL(fc, options.defaultTimezone)
        let colRef = getIdentifier(column)
        if (expr.key.transformers.length) {
            validateTransformerChain(expr.key.transformers, registry)
            colRef = applyTransformerSQL(colRef, expr.key.transformers, 'starrocks', registry)
        }
        return `${colRef} ${expr.operator} ${sqlValue}`
    }

    const rhsRef = expr.valueType === LiteralKind.COLUMN ? resolveRhsColumnRef(String(expr.value), columns) : null

    if (rhsRef !== null) {
        let colRef = getIdentifier(column)
        if (expr.key.transformers.length) {
            validateTransformerChain(expr.key.transformers, registry)
            colRef = applyTransformerSQL(colRef, expr.key.transformers, 'starrocks', registry)
        }
        switch (expr.operator) {
            case Operator.REGEX:
                return `regexp(${colRef}, ${rhsRef})`
            case Operator.NOT_REGEX:
                return `NOT regexp(${colRef}, ${rhsRef})`
            default:
                return `${colRef} ${expr.operator} ${rhsRef}`
        }
    }

    // The values allowlist constrains equality values only: patterns
    // (like/regex) and null presence predicates are not domain values.
    if (
        (expr.operator === Operator.EQUALS || expr.operator === Operator.NOT_EQUALS) &&
        expr.valueType !== LiteralKind.NULL &&
        column.values &&
        column.values.length > 0
    ) {
        if (!column.values.includes(String(expr.value))) throw new Error(`unknown value: ${expr.value}`)
    }

    if (column.flyqlType() && !expr.key.transformers.length) {
        validateOperation(expr.value, column.flyqlType(), expr.operator)
    }

    let colRef = getIdentifier(column)
    if (expr.key.transformers.length) {
        validateTransformerChain(expr.key.transformers, registry)
        colRef = applyTransformerSQL(colRef, expr.key.transformers, 'starrocks', registry)
    }

    switch (expr.operator) {
        case Operator.REGEX: {
            const value = escapeParam(String(expr.value))
            return `regexp(${colRef}, ${value})`
        }
        case Operator.NOT_REGEX: {
            const value = escapeParam(String(expr.value))
            return `NOT regexp(${colRef}, ${value})`
        }
        case Operator.EQUALS:
        case Operator.NOT_EQUALS: {
            if (expr.valueType === LiteralKind.NULL) {
                return expr.operator === Operator.EQUALS ? `${colRef} IS NULL` : `${colRef} IS NOT NULL`
            }
            if (expr.valueType === LiteralKind.BOOLEAN) {
                const boolLiteral = expr.value ? 'true' : 'false'
                return `${colRef} ${expr.operator} ${boolLiteral}`
            }
            const escapedValue = escapeParam(expr.value)
            return `${colRef} ${expr.operator} ${escapedValue}`
        }
        default: {
            const value = escapeParam(expr.value)
            return `${colRef} ${expr.operator} ${value}`
        }
    }
}

function isNullComparison(expr) {
    return (
        expr.valueType === LiteralKind.NULL &&
        (expr.operator === Operator.EQUALS || expr.operator === Operator.NOT_EQUALS)
    )
}

// Returns the null test for a map, array or struct value. StarRocks gives
// NULL for a missing key and for an index after the end.
function nullTestSQL(expr, leafExpr) {
    return expr.operator === Operator.EQUALS ? `${leafExpr} IS NULL` : `${leafExpr} IS NOT NULL`
}

// Returns the null test for a JSON path of a key that can have transformers.
// A chain that starts with a transformer that accepts any input (a cast)
// gives null for a missing path, for a JSON null and for a value that does
// not fit, so the test is on the result of the chain. Other transformers are
// only validated.
function jsonNullComparisonSQL(expr, columnExp) {
    if (getTransformerInputType(expr.key.transformers) === Type.Any) {
        const leafExpr = applyTransformerSQL(`cast(${columnExp} as string)`, expr.key.transformers, 'starrocks')
        return nullTestSQL(expr, leafExpr)
    }
    applyTransformerSQL(columnExp, expr.key.transformers, 'starrocks')
    return jsonNullTestSQL(expr, columnExp)
}

// Returns the null test for a JSON path. A missing path is an SQL NULL, but
// a JSON null is a JSON value, so the test compares with the two.
function jsonNullTestSQL(expr, leafExpr) {
    if (expr.operator === Operator.EQUALS) {
        return `(${leafExpr} IS NULL OR ${leafExpr} = parse_json('null'))`
    }
    return `(${leafExpr} IS NOT NULL AND ${leafExpr} != parse_json('null'))`
}

function expressionToSQLSegmented(expr, columns) {
    const reverseOperator = expr.operator === Operator.NOT_REGEX ? 'NOT ' : ''
    const operator = operatorToStarRocksOperator[expr.operator]
    const columnName = expr.key.segments[0]
    const column = getColumn(columns, columnName)
    if (!column) throw new Error(`unknown column: ${columnName}`)

    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    if (column.flyqlType() && !hasTransformers) validateOperation(expr.value, column.flyqlType(), expr.operator)

    const colId = getIdentifier(column)
    const isRegexOp = expr.operator === Operator.REGEX || expr.operator === Operator.NOT_REGEX

    if (column.flyqlType() === Type.JSON) {
        const jsonPath = expr.key.segments.slice(1)
        for (const part of jsonPath) validateJSONPathPart(part)
        const jsonPathStr = jsonPath.map((p) => quoteJsonPathPart(p)).join('->')
        const rhsRef = expr.valueType === LiteralKind.COLUMN ? resolveRhsColumnRef(String(expr.value), columns) : null
        const value = rhsRef !== null ? rhsRef : escapeParam(expr.value)
        let columnExp = `${colId}->${jsonPathStr}`
        if (isNullComparison(expr)) {
            return jsonNullComparisonSQL(expr, columnExp)
        }
        if (isRegexOp || hasTransformers) {
            columnExp = `cast(${columnExp} as string)`
        }
        if (hasTransformers) {
            columnExp = applyTransformerSQL(columnExp, expr.key.transformers, 'starrocks')
        }
        return `${columnExp} ${reverseOperator}${operator} ${value}`
    } else if (column.flyqlType() === Type.Map) {
        const mapPath = expr.key.segments.slice(1).map((p) => escapeParam(p))
        const mapKey = mapPath.join('][')
        const rhsRef = expr.valueType === LiteralKind.COLUMN ? resolveRhsColumnRef(String(expr.value), columns) : null
        const value = rhsRef !== null ? rhsRef : escapeParam(expr.value)
        let columnExp = `${colId}[${mapKey}]`
        if (hasTransformers) {
            columnExp = applyTransformerSQL(columnExp, expr.key.transformers, 'starrocks')
        }
        if (isNullComparison(expr)) return nullTestSQL(expr, columnExp)
        return `${columnExp} ${reverseOperator}${operator} ${value}`
    } else if (column.flyqlType() === Type.Array) {
        const arrayIndexStr = expr.key.segments.slice(1).join('.')
        const arrayIndex = parseArrayIndex(arrayIndexStr)
        if (isNaN(arrayIndex)) throw new Error(`invalid array index, expected number: ${arrayIndexStr}`)
        const sqlIndex = arrayIndex + 1
        const rhsRef = expr.valueType === LiteralKind.COLUMN ? resolveRhsColumnRef(String(expr.value), columns) : null
        const value = rhsRef !== null ? rhsRef : escapeParam(expr.value)
        let columnExp = `${colId}[${sqlIndex}]`
        if (hasTransformers) {
            columnExp = applyTransformerSQL(columnExp, expr.key.transformers, 'starrocks')
        }
        if (isNullComparison(expr)) return nullTestSQL(expr, columnExp)
        return `${columnExp} ${reverseOperator}${operator} ${value}`
    } else if (column.flyqlType() === Type.Struct) {
        const structPath = expr.key.segments.slice(1)
        const structColumn = quoteStructPath(structPath)
        const rhsRef = expr.valueType === LiteralKind.COLUMN ? resolveRhsColumnRef(String(expr.value), columns) : null
        const value = rhsRef !== null ? rhsRef : escapeParam(expr.value)
        let columnExp = `${colId}.${structColumn}`
        if (hasTransformers) {
            columnExp = applyTransformerSQL(columnExp, expr.key.transformers, 'starrocks')
        }
        if (isNullComparison(expr)) return nullTestSQL(expr, columnExp)
        return `${columnExp} ${reverseOperator}${operator} ${value}`
    } else if (column.flyqlType() === Type.JSONString) {
        const jsonPath = expr.key.segments.slice(1)
        for (const part of jsonPath) validateJSONPathPart(part)
        const jsonPathStr = jsonPath.map((p) => quoteJsonPathPart(p)).join('->')
        const rhsRef = expr.valueType === LiteralKind.COLUMN ? resolveRhsColumnRef(String(expr.value), columns) : null
        const value = rhsRef !== null ? rhsRef : escapeParam(expr.value)
        let columnExp = `parse_json(${colId})->${jsonPathStr}`
        if (isNullComparison(expr)) {
            return jsonNullComparisonSQL(expr, columnExp)
        }
        if (isRegexOp || hasTransformers) {
            columnExp = `cast(${columnExp} as string)`
        }
        if (hasTransformers) {
            columnExp = applyTransformerSQL(columnExp, expr.key.transformers, 'starrocks')
        }
        return `${columnExp} ${reverseOperator}${operator} ${value}`
    } else {
        throw new Error('path search for unsupported column type')
    }
}

// Checks in/not-in list elements against the column's values allowlist.
// Null elements and resolvable column references are not domain values
// and are skipped.
function validateInListAgainstAllowedValues(expr, allowed, columns) {
    for (let i = 0; i < expr.values.length; i++) {
        const v = expr.values[i]
        if (expr.valuesTypes && i < expr.valuesTypes.length) {
            if (expr.valuesTypes[i] === LiteralKind.NULL) {
                continue
            }
            if (expr.valuesTypes[i] === LiteralKind.COLUMN && resolveRhsColumnRef(String(v), columns) !== null) {
                continue
            }
        }
        if (!allowed.includes(String(v))) {
            throw new Error(`unknown value: ${v}`)
        }
    }
}

function inExpressionToSQL(expr, columns) {
    const isNotIn = expr.operator === Operator.NOT_IN
    if (!expr.values || expr.values.length === 0) return isNotIn ? '1' : '0'

    const columnName = expr.key.segments[0]
    const column = getColumn(columns, columnName)
    if (!column) throw new Error(`unknown column: ${columnName}`)

    if (column.values && column.values.length > 0 && !expr.key.isSegmented) {
        validateInListAgainstAllowedValues(expr, column.values, columns)
    }

    // A date has the same result as its text in quotes.
    const kinds = expr.valuesTypes?.map((kind) => (kind === LiteralKind.DATE ? LiteralKind.STRING : kind))
    const isHeterogeneous = kinds && new Set(kinds).size > 1
    // The chain sets the type of the value, so the type of the column does
    // not apply to the list.
    const hasKeyTransformers = expr.key.transformers && expr.key.transformers.length > 0
    const hasColumns = expr.valuesTypes?.includes(LiteralKind.COLUMN)
    if (column.flyqlType() && !expr.key.isSegmented && !isHeterogeneous && !hasColumns && !hasKeyTransformers) {
        validateInListTypes(expr.values, column.flyqlType())
    }

    const valueParts = []
    for (let i = 0; i < expr.values.length; i++) {
        let rhsRef = null
        if (expr.valuesTypes && i < expr.valuesTypes.length && expr.valuesTypes[i] === LiteralKind.COLUMN) {
            rhsRef = resolveRhsColumnRef(String(expr.values[i]), columns)
        }
        valueParts.push(rhsRef !== null ? rhsRef : escapeParam(expr.values[i]))
    }
    const valuesSQL = valueParts.join(', ')
    const sqlOp = isNotIn ? 'NOT IN' : 'IN'

    const colId = getIdentifier(column)

    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    if (expr.key.isSegmented) {
        if (column.flyqlType() === Type.JSON) {
            const jsonPath = expr.key.segments.slice(1)
            for (const part of jsonPath) validateJSONPathPart(part)
            const jsonPathStr = jsonPath.map((p) => quoteJsonPathPart(p)).join('->')
            let leafExpr = `${colId}->${jsonPathStr}`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(`cast(${leafExpr} as string)`, expr.key.transformers, 'starrocks')
            }
            return `${leafExpr} ${sqlOp} (${valuesSQL})`
        } else if (column.flyqlType() === Type.Map) {
            const mapPath = expr.key.segments.slice(1).map((p) => escapeParam(p))
            const mapKey = mapPath.join('][')
            let leafExpr = `${colId}[${mapKey}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            return `${leafExpr} ${sqlOp} (${valuesSQL})`
        } else if (column.flyqlType() === Type.Array) {
            const arrayIndexStr = expr.key.segments.slice(1).join('.')
            const arrayIndex = parseArrayIndex(arrayIndexStr)
            if (isNaN(arrayIndex)) throw new Error(`invalid array index, expected number: ${arrayIndexStr}`)
            const sqlIndex = arrayIndex + 1
            let leafExpr = `${colId}[${sqlIndex}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            return `${leafExpr} ${sqlOp} (${valuesSQL})`
        } else if (column.flyqlType() === Type.Struct) {
            const structColumn = quoteStructPath(expr.key.segments.slice(1))
            let leafExpr = `${colId}.${structColumn}`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            return `${leafExpr} ${sqlOp} (${valuesSQL})`
        } else if (column.flyqlType() === Type.JSONString) {
            const jsonPath = expr.key.segments.slice(1)
            const jsonPathStr = jsonPath.map((p) => quoteJsonPathPart(p)).join('->')
            let leafExpr = `parse_json(${colId})->${jsonPathStr}`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(`cast(${leafExpr} as string)`, expr.key.transformers, 'starrocks')
            }
            return `${leafExpr} ${sqlOp} (${valuesSQL})`
        } else {
            throw new Error('path search for unsupported column type')
        }
    }

    let colRef = colId
    if (hasTransformers) {
        colRef = applyTransformerSQL(colRef, expr.key.transformers, 'starrocks')
    }

    return `${colRef} ${sqlOp} (${valuesSQL})`
}

function truthyExpressionToSQL(expr, columns) {
    const columnName = expr.key.segments[0]
    const column = getColumn(columns, columnName)
    if (!column) throw new Error(`unknown column: ${columnName}`)

    const colId = getIdentifier(column)

    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    if (expr.key.isSegmented) {
        if (column.flyqlType() === Type.JSON) {
            const jsonPath = expr.key.segments.slice(1)
            for (const part of jsonPath) validateJSONPathPart(part)
            const jsonPathStr = jsonPath.map((p) => quoteJsonPathPart(p)).join('->')
            let leafExpr = `${colId}->${jsonPathStr}`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(`cast(${leafExpr} as string)`, expr.key.transformers, 'starrocks')
                return truthySQL(leafExpr, getTransformerOutputType(expr.key.transformers))
            }
            return `(${leafExpr} IS NOT NULL)`
        } else if (column.flyqlType() === Type.Map) {
            const mapKey = escapeParam(expr.key.segments.slice(1).join('.'))
            let leafExpr = `${colId}[${mapKey}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            return `(element_at(${colId}, ${mapKey}) IS NOT NULL AND ${truthyValueSQL(leafExpr, getTransformerOutputType(expr.key.transformers))})`
        } else if (column.flyqlType() === Type.Array) {
            const arrayIndex = parseArrayIndex(expr.key.segments.slice(1).join('.'))
            if (isNaN(arrayIndex))
                throw new Error(`invalid array index, expected number: ${expr.key.segments.slice(1).join('.')}`)
            const sqlIndex = arrayIndex + 1
            let leafExpr = `${colId}[${sqlIndex}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            return `(array_length(${colId}) >= ${sqlIndex} AND ${truthyValueSQL(leafExpr, getTransformerOutputType(expr.key.transformers))})`
        } else if (column.flyqlType() === Type.Struct) {
            const structColumn = quoteStructPath(expr.key.segments.slice(1))
            let leafExpr = `${colId}.${structColumn}`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            return truthySQL(leafExpr, getTransformerOutputType(expr.key.transformers))
        } else if (column.flyqlType() === Type.JSONString) {
            const jsonPath = expr.key.segments.slice(1)
            const jsonPathStr = jsonPath.map((p) => quoteJsonPathPart(p)).join('->')
            let leafExpr = `parse_json(${colId})->${jsonPathStr}`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(`cast(${leafExpr} as string)`, expr.key.transformers, 'starrocks')
                return `(json_exists(parse_json(${colId}), ${jsonPathStr}) AND ${truthyValueSQL(leafExpr, getTransformerOutputType(expr.key.transformers))})`
            }
            return `(json_exists(parse_json(${colId}), ${jsonPathStr}) AND ${leafExpr} != '')`
        } else {
            throw new Error('path search for unsupported column type')
        }
    }

    if (hasTransformers) {
        const colRef = applyTransformerSQL(colId, expr.key.transformers, 'starrocks')
        // The transformer chain sets the type of the value.
        return truthySQL(colRef, getTransformerOutputType(expr.key.transformers))
    }

    if (column.flyqlType() === Type.JSONString) {
        return `(${colId} IS NOT NULL AND ${colId} != '' AND json_length(${colId}) > 0)`
    }

    switch (column.flyqlType()) {
        case Type.Bool:
            return colId
        case Type.String:
            return `(${colId} IS NOT NULL AND ${colId} != '')`
        case Type.Int:
        case Type.Float:
            return `(${colId} IS NOT NULL AND ${colId} != 0)`
        case Type.Date:
            return `(${colId} IS NOT NULL)`
        default:
            return `(${colId} IS NOT NULL)`
    }
}

// `columns` must come from expandColumns. The tree walk calls this function
// directly, so it resolves the nested key itself.
function falsyExpressionToSQL(sourceExpr, columns) {
    const expr = resolveNestedKey(sourceExpr, columns)
    const columnName = expr.key.segments[0]
    const column = getColumn(columns, columnName)
    if (!column) throw new Error(`unknown column: ${columnName}`)

    const colId = getIdentifier(column)

    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    if (expr.key.isSegmented) {
        if (column.flyqlType() === Type.JSON) {
            const jsonPath = expr.key.segments.slice(1)
            for (const part of jsonPath) validateJSONPathPart(part)
            const jsonPathStr = jsonPath.map((p) => quoteJsonPathPart(p)).join('->')
            let leafExpr = `${colId}->${jsonPathStr}`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(`cast(${leafExpr} as string)`, expr.key.transformers, 'starrocks')
                return falsySQL(leafExpr, getTransformerOutputType(expr.key.transformers))
            }
            return `(${leafExpr} IS NULL)`
        } else if (column.flyqlType() === Type.Map) {
            const mapKey = escapeParam(expr.key.segments.slice(1).join('.'))
            let leafExpr = `${colId}[${mapKey}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            return `(element_at(${colId}, ${mapKey}) IS NULL OR ${falsyChainValueSQL(leafExpr, expr.key.transformers)})`
        } else if (column.flyqlType() === Type.Array) {
            const arrayIndex = parseArrayIndex(expr.key.segments.slice(1).join('.'))
            if (isNaN(arrayIndex)) throw new Error(`invalid array index`)
            const sqlIndex = arrayIndex + 1
            let leafExpr = `${colId}[${sqlIndex}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            return `(array_length(${colId}) < ${sqlIndex} OR ${falsyChainValueSQL(leafExpr, expr.key.transformers)})`
        } else if (column.flyqlType() === Type.Struct) {
            const structColumn = quoteStructPath(expr.key.segments.slice(1))
            let leafExpr = `${colId}.${structColumn}`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            return falsySQL(leafExpr, getTransformerOutputType(expr.key.transformers))
        } else if (column.flyqlType() === Type.JSONString) {
            const jsonPath = expr.key.segments.slice(1)
            const jsonPathStr = jsonPath.map((p) => quoteJsonPathPart(p)).join('->')
            let leafExpr = `parse_json(${colId})->${jsonPathStr}`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(`cast(${leafExpr} as string)`, expr.key.transformers, 'starrocks')
                return `(${colId} IS NULL OR NOT json_exists(parse_json(${colId}), ${jsonPathStr}) OR ${falsyChainValueSQL(leafExpr, expr.key.transformers)})`
            }
            return `(${colId} IS NULL OR NOT json_exists(parse_json(${colId}), ${jsonPathStr}) OR ${leafExpr} = '')`
        } else {
            throw new Error('path search for unsupported column type')
        }
    }

    if (hasTransformers) {
        const colRef = applyTransformerSQL(colId, expr.key.transformers, 'starrocks')
        return falsySQL(colRef, getTransformerOutputType(expr.key.transformers))
    }

    if (column.flyqlType() === Type.JSONString) {
        return `(${colId} IS NULL OR ${colId} = '' OR json_length(${colId}) = 0)`
    }

    switch (column.flyqlType()) {
        case Type.Bool:
            return `NOT ${colId}`
        case Type.String:
            return `(${colId} IS NULL OR ${colId} = '')`
        case Type.Int:
        case Type.Float:
            return `(${colId} IS NULL OR ${colId} = 0)`
        case Type.Date:
            return `(${colId} IS NULL)`
        default:
            return `(${colId} IS NULL)`
    }
}

function hasExpressionToSQL(expr, columns) {
    const isNotHas = expr.operator === Operator.NOT_HAS
    const columnName = expr.key.segments[0]
    const column = getColumn(columns, columnName)
    if (!column) throw new Error(`unknown column: ${columnName}`)

    const rhsRef = expr.valueType === LiteralKind.COLUMN ? resolveRhsColumnRef(String(expr.value), columns) : null
    const value = rhsRef !== null ? rhsRef : escapeParam(expr.value)
    const colId = getIdentifier(column)

    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    if (expr.key.isSegmented) {
        if (column.flyqlType() === Type.JSON) {
            const jsonPath = expr.key.segments.slice(1)
            for (const part of jsonPath) validateJSONPathPart(part)
            const jsonPathStr = jsonPath.map((p) => quoteJsonPathPart(p)).join('->')
            let columnExp = `cast(${colId}->${jsonPathStr} as string)`
            if (hasTransformers) {
                columnExp = applyTransformerSQL(columnExp, expr.key.transformers, 'starrocks')
            }
            if (isNotHas) {
                return `INSTR(${columnExp}, ${value}) = 0`
            }
            return `INSTR(${columnExp}, ${value}) > 0`
        } else if (column.flyqlType() === Type.Map) {
            const mapPath = expr.key.segments.slice(1).map((p) => escapeParam(p))
            const mapKey = mapPath.join('][')
            let leafExpr = `${colId}[${mapKey}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            if (isNotHas) {
                return `INSTR(${leafExpr}, ${value}) = 0`
            }
            return `INSTR(${leafExpr}, ${value}) > 0`
        } else if (column.flyqlType() === Type.Array) {
            const arrayIndexStr = expr.key.segments.slice(1).join('.')
            const arrayIndex = parseArrayIndex(arrayIndexStr)
            if (isNaN(arrayIndex)) throw new Error(`invalid array index, expected number: ${arrayIndexStr}`)
            const sqlIndex = arrayIndex + 1
            let leafExpr = `${colId}[${sqlIndex}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            if (isNotHas) {
                return `INSTR(${leafExpr}, ${value}) = 0`
            }
            return `INSTR(${leafExpr}, ${value}) > 0`
        } else if (column.flyqlType() === Type.Struct) {
            const structPath = expr.key.segments.slice(1)
            const structColumn = quoteStructPath(structPath)
            let leafExpr = `${colId}.${structColumn}`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            if (isNotHas) {
                return `INSTR(${leafExpr}, ${value}) = 0`
            }
            return `INSTR(${leafExpr}, ${value}) > 0`
        } else if (column.flyqlType() === Type.JSONString) {
            const jsonPath = expr.key.segments.slice(1)
            for (const part of jsonPath) validateJSONPathPart(part)
            const jsonPathStr = jsonPath.map((p) => quoteJsonPathPart(p)).join('->')
            let columnExp = `cast(parse_json(${colId})->${jsonPathStr} as string)`
            if (hasTransformers) {
                columnExp = applyTransformerSQL(columnExp, expr.key.transformers, 'starrocks')
            }
            if (isNotHas) {
                return `INSTR(${columnExp}, ${value}) = 0`
            }
            return `INSTR(${columnExp}, ${value}) > 0`
        } else {
            throw new Error('path search for unsupported column type')
        }
    }

    let colRef = colId
    if (hasTransformers) {
        colRef = applyTransformerSQL(colRef, expr.key.transformers, 'starrocks')
    }

    let isArrayResult = column.flyqlType() === Type.Array
    if (expr.key.transformers && expr.key.transformers.length) {
        const reg = defaultRegistry()
        const lastT = reg.get(expr.key.transformers[expr.key.transformers.length - 1].name)
        if (lastT && lastT.outputType === 'array') isArrayResult = true
    }

    if (isArrayResult) {
        if (isNotHas) {
            return `NOT array_contains(${colRef}, ${value})`
        }
        return `array_contains(${colRef}, ${value})`
    }

    if (column.flyqlType() === Type.Map) {
        if (isNotHas) {
            return `NOT array_contains(map_keys(${colRef}), ${value})`
        }
        return `array_contains(map_keys(${colRef}), ${value})`
    }

    if (column.flyqlType() === Type.JSON) {
        if (isNotHas) {
            return `NOT json_exists(${colRef}, concat('$.', ${value}))`
        }
        return `json_exists(${colRef}, concat('$.', ${value}))`
    }

    if (column.flyqlType() === Type.String) {
        if (isNotHas) {
            return `(${colRef} IS NULL OR INSTR(${colRef}, ${value}) = 0)`
        }
        return `INSTR(${colRef}, ${value}) > 0`
    }

    throw new Error(`has operator is not supported for column type: ${column.flyqlType()}`)
}

// StarRocks has no ILIKE operator. The case-insensitive operators compare the
// lower-case form of the two sides with LIKE.
function formatLikeSQL(leafExpr, operator, value) {
    if (operator === Operator.ILIKE) {
        return `lower(${leafExpr}) LIKE lower(${value})`
    }
    if (operator === Operator.NOT_ILIKE) {
        return `lower(${leafExpr}) NOT LIKE lower(${value})`
    }
    if (operator === Operator.NOT_LIKE) {
        return `${leafExpr} NOT LIKE ${value}`
    }
    return `${leafExpr} LIKE ${value}`
}

function likeExpressionToSQL(expr, columns, registry = null) {
    const columnName = expr.key.segments[0]
    const column = getColumn(columns, columnName)
    if (!column) throw new Error(`unknown column: ${columnName}`)

    const rhsRef = expr.valueType === LiteralKind.COLUMN ? resolveRhsColumnRef(String(expr.value), columns) : null
    const value = rhsRef !== null ? rhsRef : escapeLikeParam(expr.value)
    const colId = getIdentifier(column)
    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    if (expr.key.isSegmented) {
        if (column.flyqlType() === Type.JSON) {
            const jsonPath = expr.key.segments.slice(1)
            for (const part of jsonPath) validateJSONPathPart(part)
            const jsonPathStr = jsonPath.map((p) => quoteJsonPathPart(p)).join('->')
            let leafExpr = `cast(${colId}->${jsonPathStr} as string)`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            return formatLikeSQL(leafExpr, expr.operator, value)
        }
        if (column.flyqlType() === Type.JSONString) {
            const jsonPath = expr.key.segments.slice(1)
            for (const part of jsonPath) validateJSONPathPart(part)
            const jsonPathStr = jsonPath.map((p) => quoteJsonPathPart(p)).join('->')
            let leafExpr = `cast(parse_json(${colId})->${jsonPathStr} as string)`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            return formatLikeSQL(leafExpr, expr.operator, value)
        }
        if (column.flyqlType() === Type.Map) {
            const mapPath = expr.key.segments.slice(1).map((p) => escapeParam(p))
            const mapKey = mapPath.join('][')
            let leafExpr = `${colId}[${mapKey}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            return formatLikeSQL(leafExpr, expr.operator, value)
        }
        if (column.flyqlType() === Type.Array) {
            const arrayIndexStr = expr.key.segments.slice(1).join('.')
            const arrayIndex = parseArrayIndex(arrayIndexStr)
            if (isNaN(arrayIndex)) throw new Error(`invalid array index, expected number: ${arrayIndexStr}`)
            const sqlIndex = arrayIndex + 1
            let leafExpr = `${colId}[${sqlIndex}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            return formatLikeSQL(leafExpr, expr.operator, value)
        }
        if (column.flyqlType() === Type.Struct) {
            const structPath = expr.key.segments.slice(1)
            const structColumn = quoteStructPath(structPath)
            let leafExpr = `${colId}.${structColumn}`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'starrocks')
            }
            return formatLikeSQL(leafExpr, expr.operator, value)
        }
        throw new Error('path search for unsupported column type')
    }

    if (rhsRef !== null) {
        let colRef = colId
        if (hasTransformers) {
            validateTransformerChain(expr.key.transformers, registry)
            colRef = applyTransformerSQL(colRef, expr.key.transformers, 'starrocks', registry)
        }
        return formatLikeSQL(colRef, expr.operator, rhsRef)
    }

    if (column.flyqlType() && !hasTransformers) {
        validateOperation(expr.value, column.flyqlType(), expr.operator)
    }

    let colRef = colId
    if (hasTransformers) {
        validateTransformerChain(expr.key.transformers, registry)
        colRef = applyTransformerSQL(colRef, expr.key.transformers, 'starrocks', registry)
    }
    return formatLikeSQL(colRef, expr.operator, value)
}

// Generates the SQL of one expression. `columns` must come from expandColumns.
function expressionToSQL(sourceExpr, columns, registry = null, options = {}) {
    if (sourceExpr.valueType === LiteralKind.CONSTANT) return sourceExpr.value ? 'TRUE' : 'FALSE'
    const expr = resolveNestedKey(sourceExpr, columns)
    if (expr.valueType === LiteralKind.PARAMETER) {
        if (expr.value instanceof Parameter) {
            throw new FlyqlError(
                `unbound parameter '$${expr.value.name}' \u2014 call bindParams() before generating SQL`,
            )
        }
        throw new FlyqlError('unbound parameter \u2014 call bindParams() before generating SQL')
    }
    if (expr.values !== null && expr.values !== undefined) {
        for (const v of expr.values) {
            if (v instanceof Parameter) {
                throw new FlyqlError(
                    `unbound parameter '$${v.name}' in IN list \u2014 call bindParams() before generating SQL`,
                )
            }
        }
    }
    if (expr.value instanceof FunctionCall && expr.value.parameterArgs && expr.value.parameterArgs.length > 0) {
        throw new FlyqlError(
            `unbound parameter(s) in function ${expr.value.name}() \u2014 call bindParams() before generating SQL`,
        )
    }
    refuseUnboundArguments(expr.key.transformers)
    checkValueColumns(expr, columns)
    if (expr.operator === Operator.TRUTHY) return truthyExpressionToSQL(expr, columns)
    if (expr.operator === Operator.IN || expr.operator === Operator.NOT_IN) return inExpressionToSQL(expr, columns)
    if (expr.operator === Operator.HAS || expr.operator === Operator.NOT_HAS) return hasExpressionToSQL(expr, columns)
    if (
        expr.operator === Operator.LIKE ||
        expr.operator === Operator.NOT_LIKE ||
        expr.operator === Operator.ILIKE ||
        expr.operator === Operator.NOT_ILIKE
    ) {
        return likeExpressionToSQL(expr, columns, registry)
    }
    if (!VALID_KEY_VALUE_OPERATORS.includes(expr.operator) && expr.operator !== Operator.TRUTHY) {
        throw new Error(`invalid operator: ${expr.operator}`)
    }
    if (expr.key.isSegmented) return expressionToSQLSegmented(expr, columns)
    return expressionToSQLSimple(expr, columns, registry, options)
}

function findSingleLeafExpression(node) {
    if (!node) return null
    if (node.negated) return null
    if (node.expression) return node.expression
    if (node.left && !node.right) return findSingleLeafExpression(node.left)
    if (node.right && !node.left) return findSingleLeafExpression(node.right)
    return null
}

function walkWhere(root, columns, registry, options) {
    const { format, indentUnit } = options
    let text = ''
    let effectiveOp = ''
    let isNegated = root.negated

    if (root.expression) {
        if (isNegated && root.expression.operator === Operator.TRUTHY) {
            text = falsyExpressionToSQL(root.expression, columns)
            isNegated = false
        } else {
            text = expressionToSQL(root.expression, columns, registry, options)
        }
    } else if (isNegated && !root.expression && !(root.left && root.right)) {
        const child = root.left || root.right
        const leafExpr = findSingleLeafExpression(child)
        if (leafExpr && leafExpr.operator === Operator.TRUTHY) {
            return [falsyExpressionToSQL(leafExpr, columns), '']
        }
    }

    let leftText = ''
    let leftOp = ''
    let rightText = ''
    let rightOp = ''
    if (root.left) {
        ;[leftText, leftOp] = walkWhere(root.left, columns, registry, options)
    }
    if (root.right) {
        ;[rightText, rightOp] = walkWhere(root.right, columns, registry, options)
    }

    if (leftText && rightText) {
        if (!VALID_BOOL_OPERATORS.includes(root.boolOperator)) {
            throw new Error(`invalid bool operator: ${root.boolOperator}`)
        }
        const parentOp = root.boolOperator
        const leftSQL = wrapChild(leftText, leftOp, parentOp, { format, indentUnit })
        const rightSQL = wrapChild(rightText, rightOp, parentOp, { format, indentUnit })
        const sqlOp = boolOpToSQL[parentOp]
        if (format && (leftSQL.includes('\n') || rightSQL.includes('\n') || leftOp || rightOp)) {
            text = `${leftSQL}\n${sqlOp} ${rightSQL}`
        } else {
            text = `${leftSQL} ${sqlOp} ${rightSQL}`
        }
        effectiveOp = parentOp
    } else if (leftText) {
        text = leftText
        effectiveOp = leftOp
    } else if (rightText) {
        text = rightText
        effectiveOp = rightOp
    }

    if (isNegated && text) {
        if (format && text.includes('\n')) {
            const reindented = text.replaceAll('\n', '\n' + indentUnit)
            text = `NOT (\n${indentUnit}${reindented}\n)`
        } else {
            text = `NOT (${text})`
        }
        effectiveOp = ''
    }

    return [text, effectiveOp]
}

function normalizeOptions(options) {
    const opts = options ?? {}
    const format = !!opts.format
    const indentCount = Math.max(0, opts.indentCount ?? 2)
    const indentChar = opts.indentChar ?? ' '
    const indentUnit = indentChar.repeat(indentCount)
    return { ...opts, format, indentUnit }
}

export function generateWhere(root, columns, registry = null, options = {}) {
    if (!root) return ''
    // The nested columns are expanded one time here, not for each expression.
    const expandedColumns = expandColumns(columns)
    new TransformerBudget('starrocks', registry).addTree(root, expandedColumns)
    const [text] = walkWhere(root, expandedColumns, registry, normalizeOptions(options))
    return text
}

// SELECT clause generation

function resolveColumn(key, columns) {
    for (let i = longestPrefix(key.segments, columns); i > 0; i--) {
        const candidateKey = key.segments.slice(0, i).join('.')
        const col = getColumn(columns, candidateKey)
        if (col) {
            assertNotGroup(col, key.segments, i)
            return { column: col, path: key.segments.slice(i) }
        }
    }
    throw new Error(`unknown column: ${key.raw}`)
}

// Throws for a column on the value side that `columns` does not have. Without
// this check the name becomes a string in the SQL.
function checkValueColumns(expr, columns) {
    for (const name of valueColumnNames(expr)) {
        const key = parseColumnName(name)
        if (key === null) throw new FlyqlError(`unknown column: ${name}`)
        const { column, path } = resolveColumn(key, columns)
        buildSelectExpr(column, path)
    }
}

function resolveRhsColumnRef(value, columns) {
    try {
        const key = parseKey(value)
        const { column, path } = resolveColumn(key, columns)
        return buildSelectExpr(column, path)
    } catch {
        return null
    }
}

function buildSelectExpr(column, path) {
    const colId = getIdentifier(column)

    if (path.length === 0) return colId

    if (column.flyqlType() === Type.JSON) {
        for (const part of path) validateJSONPathPart(part)
        return `${colId}->${path.map((p) => quoteJsonPathPart(p)).join('->')}`
    }
    if (column.flyqlType() === Type.JSONString) {
        return `parse_json(${colId})->${path.map((p) => quoteJsonPathPart(p)).join('->')}`
    }
    if (column.flyqlType() === Type.Map) {
        return `${colId}[${escapeParam(path.join('.'))}]`
    }
    if (column.flyqlType() === Type.Array) {
        const index = parseArrayIndex(path.join('.'))
        if (isNaN(index)) throw new Error(`invalid array index, expected number: ${path.join('.')}`)
        const sqlIndex = index + 1
        return `${colId}[${sqlIndex}]`
    }
    if (column.flyqlType() === Type.Struct) {
        return `${colId}.${quoteStructPath(path)}`
    }
    throw new Error(`path access on non-composite column type: ${column.name}`)
}

export function generateSelect(text, columns, registry = null, options = {}) {
    // Use the canonical columns parser — see ClickHouse equivalent for rationale.
    const { format, indentUnit } = normalizeOptions(options)
    const parsedCols = parseColumns(text, { transformers: true, renderers: true })
    const expandedColumns = expandColumns(columns)
    const selectColumns = []
    const exprs = []
    const budget = new TransformerBudget('starrocks', registry)

    for (const parsed of parsedCols) {
        const key = parsed.key
        key.transformers = parsed.transformers
        const { column, path } = resolveColumn(key, expandedColumns)
        let sqlExpr = buildSelectExpr(column, path)
        if (key.transformers.length) {
            validateTransformerChain(key.transformers, registry)
            budget.add(codePointLength(sqlExpr), key.transformers)
            sqlExpr = applyTransformerSQL(sqlExpr, key.transformers, 'starrocks', registry)
        }

        let alias = parsed.alias
        if (alias) {
            sqlExpr = `${sqlExpr} AS ${quoteAlias(alias)}`
        } else if (path.length > 0) {
            // The name has no transformer part, so a "|" here is in a
            // quoted segment and belongs to the name.
            alias = key.raw
            sqlExpr = `${sqlExpr} AS ${quoteAlias(alias)}`
        }

        selectColumns.push({ key, alias, column, sqlExpr })
        exprs.push(sqlExpr)
    }

    const sql =
        format && exprs.length
            ? exprs.reduce((acc, e, i) => (i === 0 ? e : `${acc},\n${indentUnit}${e}`), '')
            : exprs.join(', ')

    return { columns: selectColumns, sql }
}
