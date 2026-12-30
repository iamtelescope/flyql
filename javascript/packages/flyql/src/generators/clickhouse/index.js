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
import { Column, newColumn, normalizeClickHouseType } from './column.js'
import { Column as FCol, ColumnSchema } from '../../core/column.js'

export { Column, newColumn, normalizeClickHouseType }

/**
 * Bridge dialect Columns to a canonical flyql.ColumnSchema for use
 * with the validator. See unify-column-type-system spec, Tech Decision #13.
 */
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

const operatorToClickHouseFunc = {
    [Operator.EQUALS]: 'equals',
    [Operator.NOT_EQUALS]: 'notEquals',
    [Operator.REGEX]: 'match',
    [Operator.NOT_REGEX]: 'match',
    [Operator.GREATER_THAN]: 'greater',
    [Operator.LOWER_THAN]: 'less',
    [Operator.GREATER_OR_EQUALS_THAN]: 'greaterOrEquals',
    [Operator.LOWER_OR_EQUALS_THAN]: 'lessOrEquals',
}

function getIdentifier(column) {
    if (column.rawIdentifier) {
        return column.rawIdentifier
    }
    return column.name
}

// ClickHouse reads backslash escapes in a backtick identifier, so a backslash
// before the closing backtick would keep the identifier open. Double the
// backslash first, then the backtick.
function quoteAlias(alias) {
    const escaped = alias.replace(/\\/g, '\\\\').replace(/`/g, '``')
    return '`' + escaped + '`'
}

const jsonKeyPattern = /^[a-zA-Z_][.a-zA-Z0-9_-]*$/

const escapeCharsMap = {
    '\b': '\\b',
    '\f': '\\f',
    '\r': '\\r',
    '\n': '\\n',
    '\t': '\\t',
    '\0': '\\0',
    '\x07': '\\a',
    '\v': '\\v',
    '\\': '\\\\',
    "'": "\\'",
}

function validateJSONPathPart(part) {
    if (!part) {
        throw new Error('Invalid JSON path part')
    }
    if (!jsonKeyPattern.test(part)) {
        throw new Error('Invalid JSON path part')
    }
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

const DATETIME_TYPE_RE =
    /^\s*(?:(?:nullable|lowcardinality)\s*\(\s*)*(?:datetime|datetime32|datetime64|timestamp)\s*(?:[()]|$)/i
const DATETIME_WITH_ZONE_RE =
    /^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.([0-9]{1,9}))?(?:Z|[+-][0-9]{2}:?[0-9]{2})$/

/**
 * The number of fraction digits of a text with `Z` or an offset that is
 * compared with a DateTime column. Null for all other values.
 */
function zonedDatetimeScale(value, expr, column) {
    if (
        typeof value !== 'string' ||
        expr.key.isSegmented ||
        expr.key.transformers.length > 0 ||
        !DATETIME_TYPE_RE.test(column.rawType())
    ) {
        return null
    }
    const match = DATETIME_WITH_ZONE_RE.exec(value)
    return match ? (match[1] || '').replace(/0+$/, '').length : null
}

/**
 * The SQL of a value to compare with a column. ClickHouse does not read `Z` or
 * an offset in a text for a DateTime column, so such a text needs a function.
 */
function escapeValueForColumn(value, expr, column) {
    const escaped = escapeParam(value)
    const scale = zonedDatetimeScale(value, expr, column)
    return scale === null ? escaped : `parseDateTime64BestEffort(${escaped}, ${scale})`
}

export function escapeParam(item) {
    if (item === null || item === undefined) {
        return 'NULL'
    }

    if (typeof item === 'string') {
        let result = "'"
        for (const c of item) {
            if (escapeCharsMap[c] !== undefined) {
                result += escapeCharsMap[c]
            } else {
                result += c
            }
        }
        result += "'"
        return result
    }

    if (typeof item === 'boolean') {
        return item ? 'true' : 'false'
    }

    if (typeof item === 'bigint') {
        return String(item)
    }

    if (typeof item === 'number') {
        if (!Number.isFinite(item)) {
            throw new Error(`unsupported numeric value for escapeParam: ${item}`)
        }
        return String(item)
    }

    throw new Error(`unsupported type for escapeParam: ${typeof item}`)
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
            return 'now()'
        case 'today': {
            const timezone = fc.timezone || tz || 'UTC'
            return `toDate(toTimezone(now(), ${escapeParam(timezone)}))`
        }
        case 'startOf': {
            const timezone = fc.timezone || tz || 'UTC'
            const escapedTz = escapeParam(timezone)
            switch (fc.unit) {
                case 'day':
                    return `toStartOfDay(toTimezone(now(), ${escapedTz}))`
                case 'week':
                    return `toStartOfWeek(toTimezone(now(), ${escapedTz}), 1)`
                case 'month':
                    return `toStartOfMonth(toTimezone(now(), ${escapedTz}))`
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
            return `(now() - ${intervals.join(' - ')})`
        }
        default:
            throw new Error(`unsupported function: ${fc.name}`)
    }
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
        const result = resolveColumn(key, columns)
        return buildSelectExpr(result.column, result.path)
    } catch {
        return null
    }
}

function expressionToSQLSimple(expr, columns, registry = null, options = {}) {
    const columnName = expr.key.segments[0]
    const column = getColumn(columns, columnName)
    if (!column) {
        throw new Error(`unknown column: ${columnName}`)
    }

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
            colRef = applyTransformerSQL(colRef, expr.key.transformers, 'clickhouse', registry)
        }
        return `${colRef} ${expr.operator} ${sqlValue}`
    }

    let rhsRef = null
    if (expr.valueType === LiteralKind.COLUMN) {
        rhsRef = resolveRhsColumnRef(String(expr.value), columns)
    }

    if (rhsRef !== null) {
        let colRef = getIdentifier(column)
        if (expr.key.transformers.length) {
            validateTransformerChain(expr.key.transformers, registry)
            colRef = applyTransformerSQL(colRef, expr.key.transformers, 'clickhouse', registry)
        }
        switch (expr.operator) {
            case Operator.REGEX:
                return `match(${colRef}, ${rhsRef})`
            case Operator.NOT_REGEX:
                return `NOT match(${colRef}, ${rhsRef})`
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
        const valueStr = String(expr.value)
        if (!column.values.includes(valueStr)) {
            throw new Error(`unknown value: ${expr.value}`)
        }
    }

    if (column.flyqlType() && !expr.key.transformers.length) {
        validateOperation(expr.value, column.flyqlType(), expr.operator)
    }

    let colRef = getIdentifier(column)
    if (expr.key.transformers.length) {
        validateTransformerChain(expr.key.transformers, registry)
        colRef = applyTransformerSQL(colRef, expr.key.transformers, 'clickhouse', registry)
    }

    switch (expr.operator) {
        case Operator.REGEX: {
            const value = escapeParam(String(expr.value))
            return `match(${colRef}, ${value})`
        }
        case Operator.NOT_REGEX: {
            const value = escapeParam(String(expr.value))
            return `NOT match(${colRef}, ${value})`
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
            const escapedValue = escapeValueForColumn(expr.value, expr, column)
            return `${colRef} ${expr.operator} ${escapedValue}`
        }
        default: {
            const value = escapeValueForColumn(expr.value, expr, column)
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

// Returns the SQL that reads a value from a JSON text column.
// JSONExtractString gives '' for a JSON number. When the first transformer
// accepts any input (a cast), the leaf also reads the raw text of a value
// that is not a string, so that a JSON number can be cast.
function jsonStringLeaf(colId, jsonPathStr, transformers) {
    const text = `JSONExtractString(${colId}, ${jsonPathStr})`
    if (getTransformerInputType(transformers) !== Type.Any) return text
    return `if(JSONType(${colId}, ${jsonPathStr}) = 'String', ${text}, JSONExtractRaw(${colId}, ${jsonPathStr}))`
}

// Returns the SQL that reads a path of a JSON column for a transformer chain.
// A cast of the dynamic value of the path would also convert a boolean, so
// when the first transformer accepts any input (a cast), the leaf is the text
// of the value.
function jsonTypeLeaf(pathAccess, transformers) {
    if (getTransformerInputType(transformers) !== Type.Any) return pathAccess
    return `toString(${pathAccess})`
}

function expressionToSQLSegmented(expr, columns) {
    const reverseOperator = expr.operator === Operator.NOT_REGEX ? 'NOT ' : ''
    const funcName = operatorToClickHouseFunc[expr.operator]
    if (!funcName) {
        throw new Error(`unsupported operator for segmented expression: ${expr.operator}`)
    }
    const columnName = expr.key.segments[0]

    const column = getColumn(columns, columnName)
    if (!column) {
        throw new Error(`unknown column: ${columnName}`)
    }

    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    if (column.flyqlType() && !hasTransformers) {
        validateOperation(expr.value, column.flyqlType(), expr.operator)
    }

    const colId = getIdentifier(column)

    if (column.flyqlType() === Type.JSONString) {
        const jsonPath = expr.key.segments.slice(1)
        const jsonPathParts = jsonPath.map((p) => escapeParam(p))
        const jsonPathStr = jsonPathParts.join(', ')

        if (isNullComparison(expr)) {
            // JSONExtractString gives '' for a missing key and for a JSON
            // null, so the test uses the presence and the type of the
            // value. A transformer can also give null (a cast of a value that
            // is not a number), so its result is tested too.
            if (hasTransformers) {
                const leafExpr = applyTransformerSQL(
                    jsonStringLeaf(colId, jsonPathStr, expr.key.transformers),
                    expr.key.transformers,
                    'clickhouse',
                )
                if (expr.operator === Operator.EQUALS) {
                    return `(NOT JSONHas(${colId}, ${jsonPathStr}) OR JSONType(${colId}, ${jsonPathStr}) = 'Null' OR ${leafExpr} IS NULL)`
                }
                return `(JSONHas(${colId}, ${jsonPathStr}) AND JSONType(${colId}, ${jsonPathStr}) != 'Null' AND ${leafExpr} IS NOT NULL)`
            }
            if (expr.operator === Operator.EQUALS) {
                return `(NOT JSONHas(${colId}, ${jsonPathStr}) OR JSONType(${colId}, ${jsonPathStr}) = 'Null')`
            }
            return `(JSONHas(${colId}, ${jsonPathStr}) AND JSONType(${colId}, ${jsonPathStr}) != 'Null')`
        }

        let rhsRef = null
        if (expr.valueType === LiteralKind.COLUMN) {
            rhsRef = resolveRhsColumnRef(String(expr.value), columns)
        }
        let text
        if (rhsRef !== null) {
            let leafExpr = jsonStringLeaf(colId, jsonPathStr, expr.key.transformers)
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            text = `${reverseOperator}${funcName}(${leafExpr}, ${rhsRef})`
        } else {
            const strValue = escapeParam(expr.value)
            if (hasTransformers) {
                const leafExpr = applyTransformerSQL(
                    jsonStringLeaf(colId, jsonPathStr, expr.key.transformers),
                    expr.key.transformers,
                    'clickhouse',
                )
                text = `${reverseOperator}${funcName}(${leafExpr}, ${strValue})`
            } else {
                const multiIf = [
                    `JSONType(${colId}, ${jsonPathStr}) = 'String', ${funcName}(JSONExtractString(${colId}, ${jsonPathStr}), ${strValue})`,
                ]

                if (
                    (typeof expr.value === 'number' || typeof expr.value === 'bigint') &&
                    expr.operator !== Operator.REGEX &&
                    expr.operator !== Operator.NOT_REGEX
                ) {
                    const numValue = String(expr.value)
                    multiIf.push(
                        `JSONType(${colId}, ${jsonPathStr}) = 'Int64', ${funcName}(JSONExtractInt(${colId}, ${jsonPathStr}), ${numValue})`,
                        `JSONType(${colId}, ${jsonPathStr}) = 'Double', ${funcName}(JSONExtractFloat(${colId}, ${jsonPathStr}), ${numValue})`,
                        `JSONType(${colId}, ${jsonPathStr}) = 'Bool', ${funcName}(JSONExtractBool(${colId}, ${jsonPathStr}), ${numValue})`,
                    )
                }
                const fallback = expr.operator === Operator.NOT_REGEX ? '1' : '0'
                multiIf.push(fallback)
                text = `${reverseOperator}multiIf(${multiIf.join(',')})`
            }
        }
        if (expr.operator === Operator.NOT_EQUALS || expr.operator === Operator.NOT_REGEX) {
            text = `(JSONHas(${colId}, ${jsonPathStr}) AND ${text})`
        }
        return text
    } else if (column.flyqlType() === Type.JSON) {
        const jsonPath = expr.key.segments.slice(1)
        for (const part of jsonPath) {
            validateJSONPathPart(part)
        }
        const pathParts = jsonPath.map((part) => '`' + part + '`')
        const jsonPathStr = pathParts.join('.')
        let rhsRef = null
        if (expr.valueType === LiteralKind.COLUMN) {
            rhsRef = resolveRhsColumnRef(String(expr.value), columns)
        }
        const value = rhsRef !== null ? rhsRef : escapeParam(expr.value)
        let leafExpr = jsonTypeLeaf(`${colId}.${jsonPathStr}`, expr.key.transformers)
        if (hasTransformers) {
            leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
        }
        if (isNullComparison(expr)) {
            return expr.operator === Operator.EQUALS ? `${leafExpr} IS NULL` : `${leafExpr} IS NOT NULL`
        }
        if (expr.operator === Operator.REGEX) {
            return `match(toString(${leafExpr}), ${value})`
        }
        if (expr.operator === Operator.NOT_REGEX) {
            return `(${leafExpr} IS NOT NULL AND NOT match(toString(${leafExpr}), ${value}))`
        }
        return `${leafExpr} ${expr.operator} ${value}`
    } else if (column.flyqlType() === Type.Map) {
        const mapKey = expr.key.segments.slice(1).join('.')
        const escapedMapKey = escapeParam(mapKey)
        let rhsRef = null
        if (expr.valueType === LiteralKind.COLUMN) {
            rhsRef = resolveRhsColumnRef(String(expr.value), columns)
        }
        const value = rhsRef !== null ? rhsRef : escapeParam(expr.value)
        let leafExpr = `${colId}[${escapedMapKey}]`
        if (hasTransformers) {
            leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
        }
        if (isNullComparison(expr)) {
            // A map lookup gives the default value for a missing key, so
            // the test also uses the presence of the key.
            if (expr.operator === Operator.EQUALS) {
                return `(NOT mapContains(${colId}, ${escapedMapKey}) OR ${leafExpr} IS NULL)`
            }
            return `(mapContains(${colId}, ${escapedMapKey}) AND ${leafExpr} IS NOT NULL)`
        }
        let text = `${reverseOperator}${funcName}(${leafExpr}, ${value})`
        if (expr.operator === Operator.NOT_EQUALS || expr.operator === Operator.NOT_REGEX) {
            text = `(mapContains(${colId}, ${escapedMapKey}) AND ${text})`
        }
        return text
    } else if (column.flyqlType() === Type.Array) {
        const arrayIndexStr = expr.key.segments.slice(1).join('.')
        const arrayIndex = parseArrayIndex(arrayIndexStr)
        if (isNaN(arrayIndex)) {
            throw new Error(`invalid array index, expected number: ${arrayIndexStr}`)
        }
        const sqlIndex = arrayIndex + 1
        let rhsRef = null
        if (expr.valueType === LiteralKind.COLUMN) {
            rhsRef = resolveRhsColumnRef(String(expr.value), columns)
        }
        const value = rhsRef !== null ? rhsRef : escapeParam(expr.value)
        let leafExpr = `${colId}[${sqlIndex}]`
        if (hasTransformers) {
            leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
        }
        if (isNullComparison(expr)) {
            // An index after the end gives the default value, so the test
            // also uses the length of the array.
            if (expr.operator === Operator.EQUALS) {
                return `(length(${colId}) < ${sqlIndex} OR ${leafExpr} IS NULL)`
            }
            return `(length(${colId}) >= ${sqlIndex} AND ${leafExpr} IS NOT NULL)`
        }
        let text = `${reverseOperator}${funcName}(${leafExpr}, ${value})`
        if (expr.operator === Operator.NOT_EQUALS || expr.operator === Operator.NOT_REGEX) {
            text = `(length(${colId}) >= ${sqlIndex} AND ${text})`
        }
        return text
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

    if (!expr.values || expr.values.length === 0) {
        return isNotIn ? '1' : '0'
    }

    const columnName = expr.key.segments[0]
    const column = getColumn(columns, columnName)
    if (!column) {
        throw new Error(`unknown column: ${columnName}`)
    }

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
        valueParts.push(rhsRef !== null ? rhsRef : escapeValueForColumn(expr.values[i], expr, column))
    }
    const valuesSQL = valueParts.join(', ')

    const sqlOp = isNotIn ? 'NOT IN' : 'IN'

    const colId = getIdentifier(column)

    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    if (expr.key.isSegmented) {
        if (column.flyqlType() === Type.JSON) {
            const jsonPath = expr.key.segments.slice(1)
            for (const part of jsonPath) {
                validateJSONPathPart(part)
            }
            const pathParts = jsonPath.map((part) => `\`${part}\``).join('.')
            const pathAccess = `${colId}.${pathParts}`
            let leafExpr = `toString(${pathAccess})`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            let text = `${leafExpr} ${sqlOp} (${valuesSQL})`
            if (isNotIn) {
                text = `(${pathAccess} IS NOT NULL AND ${text})`
            }
            return text
        } else if (column.flyqlType() === Type.JSONString) {
            const jsonPath = expr.key.segments.slice(1)
            const jsonPathParts = jsonPath.map((p) => escapeParam(p))
            const jsonPathStr = jsonPathParts.join(', ')
            if (hasTransformers) {
                const leafExpr = applyTransformerSQL(
                    jsonStringLeaf(colId, jsonPathStr, expr.key.transformers),
                    expr.key.transformers,
                    'clickhouse',
                )
                let text = `${leafExpr} ${sqlOp} (${valuesSQL})`
                if (isNotIn) {
                    text = `(JSONHas(${colId}, ${jsonPathStr}) AND ${text})`
                }
                return text
            }
            const multiIf = [
                `JSONType(${colId}, ${jsonPathStr}) = 'String', JSONExtractString(${colId}, ${jsonPathStr}) IN (${valuesSQL})`,
            ]
            const valuesAreNumeric =
                expr.valuesTypes &&
                expr.valuesTypes.every(
                    (vt) => vt === LiteralKind.INTEGER || vt === LiteralKind.BIGINT || vt === LiteralKind.FLOAT,
                )
            if (valuesAreNumeric) {
                multiIf.push(
                    `JSONType(${colId}, ${jsonPathStr}) = 'Int64', JSONExtractInt(${colId}, ${jsonPathStr}) IN (${valuesSQL})`,
                    `JSONType(${colId}, ${jsonPathStr}) = 'Double', JSONExtractFloat(${colId}, ${jsonPathStr}) IN (${valuesSQL})`,
                    `JSONType(${colId}, ${jsonPathStr}) = 'Bool', JSONExtractBool(${colId}, ${jsonPathStr}) IN (${valuesSQL})`,
                )
            }
            const fallback = isNotIn ? '1' : '0'
            multiIf.push(fallback)
            const notPrefix = isNotIn ? 'NOT ' : ''
            let text = `${notPrefix}multiIf(${multiIf.join(',')})`
            if (isNotIn) {
                text = `(JSONHas(${colId}, ${jsonPathStr}) AND ${text})`
            }
            return text
        } else if (column.flyqlType() === Type.Map) {
            const mapKey = expr.key.segments.slice(1).join('.')
            const escapedMapKey = escapeParam(mapKey)
            let leafExpr = `${colId}[${escapedMapKey}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            let result = `${leafExpr} ${sqlOp} (${valuesSQL})`
            if (isNotIn) {
                result = `(mapContains(${colId}, ${escapedMapKey}) AND ${result})`
            }
            return result
        } else if (column.flyqlType() === Type.Array) {
            const arrayIndexStr = expr.key.segments.slice(1).join('.')
            const arrayIndex = parseArrayIndex(arrayIndexStr)
            if (isNaN(arrayIndex)) {
                throw new Error(`invalid array index, expected number: ${arrayIndexStr}`)
            }
            const sqlIndex = arrayIndex + 1
            let leafExpr = `${colId}[${sqlIndex}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            let result = `${leafExpr} ${sqlOp} (${valuesSQL})`
            if (isNotIn) {
                result = `(length(${colId}) >= ${sqlIndex} AND ${result})`
            }
            return result
        } else {
            throw new Error('path search for unsupported column type')
        }
    }

    let colRef = colId
    if (hasTransformers) {
        colRef = applyTransformerSQL(colRef, expr.key.transformers, 'clickhouse')
    }

    // `DateTime IN (...)` does not accept a value with a fraction.
    const scale = expr.values.reduce((max, v) => Math.max(max, zonedDatetimeScale(v, expr, column) ?? 0), 0)
    if (scale > 0 && !column.rawType().toLowerCase().includes('datetime64')) {
        colRef = `toDateTime64(${colRef}, ${scale})`
    }

    return `${colRef} ${sqlOp} (${valuesSQL})`
}

function truthyExpressionToSQL(expr, columns) {
    const columnName = expr.key.segments[0]
    const column = getColumn(columns, columnName)
    if (!column) {
        throw new Error(`unknown column: ${columnName}`)
    }

    const colId = getIdentifier(column)

    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    if (expr.key.isSegmented) {
        if (column.flyqlType() === Type.JSONString) {
            const jsonPath = expr.key.segments.slice(1)
            const jsonPathParts = jsonPath.map((p) => escapeParam(p))
            const jsonPathStr = jsonPathParts.join(', ')
            let leafExpr = jsonStringLeaf(colId, jsonPathStr, expr.key.transformers)
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            return `(JSONHas(${colId}, ${jsonPathStr}) AND ${truthyValueSQL(leafExpr, getTransformerOutputType(expr.key.transformers))})`
        } else if (column.flyqlType() === Type.JSON) {
            const jsonPath = expr.key.segments.slice(1)
            for (const part of jsonPath) {
                validateJSONPathPart(part)
            }
            const pathParts = jsonPath.map((part) => '`' + part + '`')
            const jsonPathStr = pathParts.join('.')
            let leafExpr = jsonTypeLeaf(`${colId}.${jsonPathStr}`, expr.key.transformers)
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
                return truthySQL(leafExpr, getTransformerOutputType(expr.key.transformers))
            }
            return `(${leafExpr} IS NOT NULL)`
        } else if (column.flyqlType() === Type.Map) {
            const mapKey = expr.key.segments.slice(1).join('.')
            const escapedMapKey = escapeParam(mapKey)
            let leafExpr = `${colId}[${escapedMapKey}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            return `(mapContains(${colId}, ${escapedMapKey}) AND ${truthyValueSQL(leafExpr, getTransformerOutputType(expr.key.transformers))})`
        } else if (column.flyqlType() === Type.Array) {
            const arrayIndexStr = expr.key.segments.slice(1).join('.')
            const arrayIndex = parseArrayIndex(arrayIndexStr)
            if (isNaN(arrayIndex)) {
                throw new Error(`invalid array index, expected number: ${arrayIndexStr}`)
            }
            const sqlIndex = arrayIndex + 1
            let leafExpr = `${colId}[${sqlIndex}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            return `(length(${colId}) >= ${sqlIndex} AND ${truthyValueSQL(leafExpr, getTransformerOutputType(expr.key.transformers))})`
        } else {
            throw new Error('path search for unsupported column type')
        }
    }

    if (hasTransformers) {
        const colRef = applyTransformerSQL(colId, expr.key.transformers, 'clickhouse')
        // The transformer chain sets the type of the value.
        return truthySQL(colRef, getTransformerOutputType(expr.key.transformers))
    }

    if (column.flyqlType() === Type.JSONString) {
        return `(${colId} IS NOT NULL AND ${colId} != '' AND JSONLength(${colId}) > 0)`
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
    if (!column) {
        throw new Error(`unknown column: ${columnName}`)
    }

    const colId = getIdentifier(column)

    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    if (expr.key.isSegmented) {
        if (column.flyqlType() === Type.JSONString) {
            const jsonPath = expr.key.segments.slice(1)
            const jsonPathParts = jsonPath.map((p) => escapeParam(p))
            const jsonPathStr = jsonPathParts.join(', ')
            let leafExpr = jsonStringLeaf(colId, jsonPathStr, expr.key.transformers)
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            return `(NOT JSONHas(${colId}, ${jsonPathStr}) OR ${falsyChainValueSQL(leafExpr, expr.key.transformers)})`
        } else if (column.flyqlType() === Type.JSON) {
            const jsonPath = expr.key.segments.slice(1)
            for (const part of jsonPath) {
                validateJSONPathPart(part)
            }
            const pathParts = jsonPath.map((part) => '`' + part + '`')
            const jsonPathStr = pathParts.join('.')
            let leafExpr = jsonTypeLeaf(`${colId}.${jsonPathStr}`, expr.key.transformers)
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
                return falsySQL(leafExpr, getTransformerOutputType(expr.key.transformers))
            }
            return `(${leafExpr} IS NULL)`
        } else if (column.flyqlType() === Type.Map) {
            const mapKey = expr.key.segments.slice(1).join('.')
            const escapedMapKey = escapeParam(mapKey)
            let leafExpr = `${colId}[${escapedMapKey}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            return `(NOT mapContains(${colId}, ${escapedMapKey}) OR ${falsyChainValueSQL(leafExpr, expr.key.transformers)})`
        } else if (column.flyqlType() === Type.Array) {
            const arrayIndexStr = expr.key.segments.slice(1).join('.')
            const arrayIndex = parseArrayIndex(arrayIndexStr)
            if (isNaN(arrayIndex)) {
                throw new Error(`invalid array index, expected number: ${arrayIndexStr}`)
            }
            const sqlIndex = arrayIndex + 1
            let leafExpr = `${colId}[${sqlIndex}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            return `(length(${colId}) < ${sqlIndex} OR ${falsyChainValueSQL(leafExpr, expr.key.transformers)})`
        } else {
            throw new Error('path search for unsupported column type')
        }
    }

    if (hasTransformers) {
        const colRef = applyTransformerSQL(colId, expr.key.transformers, 'clickhouse')
        return falsySQL(colRef, getTransformerOutputType(expr.key.transformers))
    }

    if (column.flyqlType() === Type.JSONString) {
        return `(${colId} IS NULL OR ${colId} = '' OR JSONLength(${colId}) = 0)`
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
    if (!column) {
        throw new Error(`unknown column: ${columnName}`)
    }

    let rhsRef = null
    if (expr.valueType === LiteralKind.COLUMN) {
        rhsRef = resolveRhsColumnRef(String(expr.value), columns)
    }
    const value = rhsRef !== null ? rhsRef : escapeParam(expr.value)
    const colId = getIdentifier(column)

    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    if (expr.key.isSegmented) {
        if (column.flyqlType() === Type.JSONString) {
            const jsonPath = expr.key.segments.slice(1)
            const jsonPathParts = jsonPath.map((p) => escapeParam(p))
            const jsonPathStr = jsonPathParts.join(', ')
            let leafExpr = jsonStringLeaf(colId, jsonPathStr, expr.key.transformers)
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            if (isNotHas) {
                return `(JSONHas(${colId}, ${jsonPathStr}) AND position(${leafExpr}, ${value}) = 0)`
            }
            return `position(${leafExpr}, ${value}) > 0`
        } else if (column.flyqlType() === Type.JSON) {
            const jsonPath = expr.key.segments.slice(1)
            for (const part of jsonPath) {
                validateJSONPathPart(part)
            }
            const pathParts = jsonPath.map((part) => `\`${part}\``).join('.')
            const pathAccess = `${colId}.${pathParts}`
            let leafExpr = `toString(${pathAccess})`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            if (isNotHas) {
                return `(${pathAccess} IS NOT NULL AND position(${leafExpr}, ${value}) = 0)`
            }
            return `position(${leafExpr}, ${value}) > 0`
        } else if (column.flyqlType() === Type.Map) {
            const mapKey = expr.key.segments.slice(1).join('.')
            const escapedMapKey = escapeParam(mapKey)
            let leafExpr = `${colId}[${escapedMapKey}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            if (isNotHas) {
                return `(mapContains(${colId}, ${escapedMapKey}) AND position(${leafExpr}, ${value}) = 0)`
            }
            return `position(${leafExpr}, ${value}) > 0`
        } else if (column.flyqlType() === Type.Array) {
            const arrayIndexStr = expr.key.segments.slice(1).join('.')
            const arrayIndex = parseArrayIndex(arrayIndexStr)
            if (isNaN(arrayIndex)) {
                throw new Error(`invalid array index, expected number: ${arrayIndexStr}`)
            }
            const sqlIndex = arrayIndex + 1
            let leafExpr = `${colId}[${sqlIndex}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            if (isNotHas) {
                return `(length(${colId}) >= ${sqlIndex} AND position(${leafExpr}, ${value}) = 0)`
            }
            return `position(${leafExpr}, ${value}) > 0`
        } else {
            throw new Error('path search for unsupported column type')
        }
    }

    let colRef = colId
    if (hasTransformers) {
        colRef = applyTransformerSQL(colRef, expr.key.transformers, 'clickhouse')
    }

    let isArrayResult = column.flyqlType() === Type.Array
    if (expr.key.transformers && expr.key.transformers.length) {
        const reg = defaultRegistry()
        const lastT = reg.get(expr.key.transformers[expr.key.transformers.length - 1].name)
        if (lastT && lastT.outputType === 'array') isArrayResult = true
    }

    if (isArrayResult) {
        if (isNotHas) {
            return `NOT has(${colRef}, ${value})`
        }
        return `has(${colRef}, ${value})`
    }

    if (column.flyqlType() === Type.Map) {
        if (isNotHas) {
            return `NOT mapContains(${colRef}, ${value})`
        }
        return `mapContains(${colRef}, ${value})`
    }

    if (column.flyqlType() === Type.JSON) {
        if (isNotHas) {
            return `(${colRef} IS NOT NULL AND NOT JSONHas(toJSONString(${colRef}), ${value}))`
        }
        return `JSONHas(toJSONString(${colRef}), ${value})`
    }

    if (column.flyqlType() === Type.JSONString) {
        if (isNotHas) {
            return `(${colRef} IS NOT NULL AND NOT JSONHas(${colRef}, ${value}))`
        }
        return `JSONHas(${colRef}, ${value})`
    }

    if (column.flyqlType() === Type.String) {
        if (isNotHas) {
            return `(${colRef} IS NULL OR position(${colRef}, ${value}) = 0)`
        }
        return `position(${colRef}, ${value}) > 0`
    }

    throw new Error(`has operator is not supported for column type: ${column.flyqlType()}`)
}

function validateOperator(op) {
    if (!VALID_KEY_VALUE_OPERATORS.includes(op) && op !== Operator.TRUTHY) {
        throw new Error(`invalid operator: ${op}`)
    }
}

function validateBoolOperator(op) {
    if (!VALID_BOOL_OPERATORS.includes(op)) {
        throw new Error(`invalid bool operator: ${op}`)
    }
}

const likeOpToSQL = {
    [Operator.LIKE]: 'LIKE',
    [Operator.NOT_LIKE]: 'NOT LIKE',
    [Operator.ILIKE]: 'ILIKE',
    [Operator.NOT_ILIKE]: 'NOT ILIKE',
}

const likeOpToFunc = {
    [Operator.LIKE]: 'like',
    [Operator.NOT_LIKE]: 'notLike',
    [Operator.ILIKE]: 'ilike',
    [Operator.NOT_ILIKE]: 'notILike',
}

function likeExpressionToSQL(expr, columns, registry = null) {
    const columnName = expr.key.segments[0]
    const column = getColumn(columns, columnName)
    if (!column) throw new Error(`unknown column: ${columnName}`)

    const sqlOp = likeOpToSQL[expr.operator]
    const funcName = likeOpToFunc[expr.operator]
    const rhsRef = expr.valueType === LiteralKind.COLUMN ? resolveRhsColumnRef(String(expr.value), columns) : null
    const value = rhsRef !== null ? rhsRef : escapeLikeParam(expr.value)
    const colId = getIdentifier(column)
    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    const isNegatedLike = expr.operator === Operator.NOT_LIKE || expr.operator === Operator.NOT_ILIKE
    if (expr.key.isSegmented) {
        if (column.flyqlType() === Type.JSONString) {
            const jsonPath = expr.key.segments.slice(1)
            const jsonPathStr = jsonPath.map((p) => escapeParam(p)).join(', ')
            let text
            if (hasTransformers) {
                const leafExpr = applyTransformerSQL(
                    jsonStringLeaf(colId, jsonPathStr, expr.key.transformers),
                    expr.key.transformers,
                    'clickhouse',
                )
                text = `${funcName}(${leafExpr}, ${value})`
            } else {
                text =
                    `multiIf(` +
                    `JSONType(${colId}, ${jsonPathStr}) = 'String', ` +
                    `${funcName}(JSONExtractString(${colId}, ${jsonPathStr}), ${value}),` +
                    `0)`
            }
            if (isNegatedLike) {
                text = `(JSONHas(${colId}, ${jsonPathStr}) AND ${text})`
            }
            return text
        }
        if (column.flyqlType() === Type.JSON) {
            const jsonPath = expr.key.segments.slice(1)
            for (const part of jsonPath) validateJSONPathPart(part)
            const jsonPathStr = jsonPath.map((p) => '`' + p + '`').join('.')
            let leafExpr = jsonTypeLeaf(`${colId}.${jsonPathStr}`, expr.key.transformers)
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            return `${leafExpr} ${sqlOp} ${value}`
        }
        if (column.flyqlType() === Type.Map) {
            const mapKey = expr.key.segments.slice(1).join('.')
            const escapedMapKey = escapeParam(mapKey)
            let leafExpr = `${colId}[${escapedMapKey}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            let result = `${funcName}(${leafExpr}, ${value})`
            if (isNegatedLike) {
                result = `(mapContains(${colId}, ${escapedMapKey}) AND ${result})`
            }
            return result
        }
        if (column.flyqlType() === Type.Array) {
            const arrayIndexStr = expr.key.segments.slice(1).join('.')
            const arrayIndex = parseArrayIndex(arrayIndexStr)
            if (isNaN(arrayIndex)) throw new Error(`invalid array index, expected number: ${arrayIndexStr}`)
            const sqlIndex = arrayIndex + 1
            let leafExpr = `${colId}[${sqlIndex}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'clickhouse')
            }
            let result = `${funcName}(${leafExpr}, ${value})`
            if (isNegatedLike) {
                result = `(length(${colId}) >= ${sqlIndex} AND ${result})`
            }
            return result
        }
        throw new Error('path search for unsupported column type')
    }

    if (rhsRef !== null) {
        let colRef = colId
        if (hasTransformers) {
            validateTransformerChain(expr.key.transformers, registry)
            colRef = applyTransformerSQL(colRef, expr.key.transformers, 'clickhouse', registry)
        }
        return `${colRef} ${sqlOp} ${rhsRef}`
    }

    if (column.flyqlType() && !hasTransformers) {
        validateOperation(expr.value, column.flyqlType(), expr.operator)
    }

    let colRef = colId
    if (hasTransformers) {
        validateTransformerChain(expr.key.transformers, registry)
        colRef = applyTransformerSQL(colRef, expr.key.transformers, 'clickhouse', registry)
    }
    return `${colRef} ${sqlOp} ${value}`
}

// Generates the SQL of one expression. `columns` must come from expandColumns.
function expressionToSQL(sourceExpr, columns, registry = null, options = {}) {
    if (sourceExpr.valueType === LiteralKind.CONSTANT) return sourceExpr.value ? '1' : '0'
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
    validateOperator(expr.operator)
    if (expr.operator === Operator.TRUTHY) {
        return truthyExpressionToSQL(expr, columns)
    }
    if (expr.operator === Operator.IN || expr.operator === Operator.NOT_IN) {
        return inExpressionToSQL(expr, columns)
    }
    if (expr.operator === Operator.HAS || expr.operator === Operator.NOT_HAS) {
        return hasExpressionToSQL(expr, columns)
    }
    if (
        expr.operator === Operator.LIKE ||
        expr.operator === Operator.NOT_LIKE ||
        expr.operator === Operator.ILIKE ||
        expr.operator === Operator.NOT_ILIKE
    ) {
        return likeExpressionToSQL(expr, columns, registry)
    }
    if (expr.key.isSegmented) {
        return expressionToSQLSegmented(expr, columns)
    }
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

// Recursive WHERE-tree walker that returns [text, effectiveOp].
// effectiveOp is '' for leaves and NOT-wrapped subtrees (atoms); otherwise
// it is the node's bool operator, or the propagated child op in a
// degenerate single-branch wrapper. Used by wrapChild at the parent
// combine step to decide whether to add parens.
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
        validateBoolOperator(root.boolOperator)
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
        // Degenerate single-branch wrapper: propagate child op upward.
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
    if (!root) {
        return ''
    }
    // The nested columns are expanded one time here, not for each expression.
    const expandedColumns = expandColumns(columns)
    new TransformerBudget('clickhouse', registry).addTree(root, expandedColumns)
    const [text] = walkWhere(root, expandedColumns, registry, normalizeOptions(options))
    return text
}

// SELECT clause generation

function resolveColumn(key, columns) {
    const segments = key.segments
    for (let i = longestPrefix(segments, columns); i > 0; i--) {
        const candidateKey = segments.slice(0, i).join('.')
        const col = getColumn(columns, candidateKey)
        if (col) {
            assertNotGroup(col, segments, i)
            return { column: col, path: segments.slice(i) }
        }
    }
    throw new Error(`unknown column: ${key.raw}`)
}

function buildSelectExpr(column, path) {
    const colId = getIdentifier(column)

    if (path.length === 0) {
        return colId
    }

    if (column.flyqlType() === Type.JSON) {
        for (const part of path) {
            validateJSONPathPart(part)
        }
        const pathParts = path.map((part) => '`' + part + '`')
        return `${colId}.${pathParts.join('.')}`
    }

    if (column.flyqlType() === Type.JSONString) {
        const jsonPathParts = path.map((p) => escapeParam(p))
        return `JSONExtractString(${colId}, ${jsonPathParts.join(', ')})`
    }

    if (column.flyqlType() === Type.Map) {
        const mapKey = path.join('.')
        const escapedKey = escapeParam(mapKey)
        return `${colId}[${escapedKey}]`
    }

    if (column.flyqlType() === Type.Array) {
        const indexStr = path.join('.')
        const index = parseArrayIndex(indexStr)
        if (isNaN(index)) {
            throw new Error(`invalid array index, expected number: ${indexStr}`)
        }
        const sqlIndex = index + 1
        return `${colId}[${sqlIndex}]`
    }

    throw new Error(`path access on non-composite column type: ${column.name}`)
}

export function generateSelect(text, columns, registry = null, options = {}) {
    // Use the canonical columns parser — it understands transformers, renderers,
    // and quoted identifiers. Renderers are UI-layer metadata; SQL emission
    // ignores them entirely and only consumes `key`, `transformers`, `alias`.
    const { format, indentUnit } = normalizeOptions(options)
    const parsedCols = parseColumns(text, { transformers: true, renderers: true })
    const expandedColumns = expandColumns(columns)
    const selectColumns = []
    const exprs = []
    const budget = new TransformerBudget('clickhouse', registry)

    for (const parsed of parsedCols) {
        const key = parsed.key
        key.transformers = parsed.transformers
        const { column, path } = resolveColumn(key, expandedColumns)

        let sqlExpr = buildSelectExpr(column, path)
        if (key.transformers.length) {
            validateTransformerChain(key.transformers, registry)
            budget.add(codePointLength(sqlExpr), key.transformers)
            sqlExpr = applyTransformerSQL(sqlExpr, key.transformers, 'clickhouse', registry)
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

        selectColumns.push({
            key,
            alias,
            column,
            sqlExpr,
        })
        exprs.push(sqlExpr)
    }

    const sql =
        format && exprs.length
            ? exprs.reduce((acc, e, i) => (i === 0 ? e : `${acc},\n${indentUnit}${e}`), '')
            : exprs.join(', ')

    return {
        columns: selectColumns,
        sql,
    }
}
