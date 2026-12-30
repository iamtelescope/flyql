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
import { parseArrayIndex, parseCanonicalIndex } from '../arrayIndex.js'
import {
    assertNotGroup,
    expandColumns,
    getColumn,
    longestPrefix,
    hasChildren,
    isResolvedNestedKey,
    resolveNestedKey,
    toFlyQLColumn,
} from '../nested.js'
import { defaultRegistry } from '../../transformers/index.js'
import { Column, newColumn, normalizePostgreSQLType } from './column.js'
import { Column as FCol, ColumnSchema } from '../../core/column.js'

export { Column, newColumn, normalizePostgreSQLType }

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

const jsonKeyPattern = /^[a-zA-Z_][.a-zA-Z0-9_-]*$/

// BEL and VT have no entry: PostgreSQL has no \a or \v escape and would
// read them as the letters a and v. These characters go into the literal as is.
const escapeCharsMap = {
    '\b': '\\b',
    '\f': '\\f',
    '\r': '\\r',
    '\n': '\\n',
    '\t': '\\t',
    '\0': '\\0',
    '\\': '\\\\',
    "'": "\\'",
}

// Extract which segments were quoted from the raw key string.
// The JS Key class doesn't expose quotedSegments like Go does,
// so we derive it by walking the raw key.
function extractQuotedSegments(raw) {
    const quoted = []
    let i = 0
    while (i < raw.length) {
        const c = raw[i]
        if (c === "'" || c === '"') {
            quoted.push(true)
            i++ // skip open quote
            while (i < raw.length && raw[i] !== c) {
                if (raw[i] === '\\') i++ // skip escape
                i++
            }
            i++ // skip close quote
            // skip until dot or end
            while (i < raw.length && raw[i] !== '.') i++
            if (i < raw.length) i++ // skip dot
        } else {
            quoted.push(false)
            while (i < raw.length && raw[i] !== '.') {
                if (raw[i] === '\\') i++
                i++
            }
            if (i < raw.length) i++ // skip dot
        }
    }
    return quoted
}

// A key from resolveNestedKey has its own list: its raw text is the key of
// the caller, with more segments before the path.
function quotedSegmentsOf(key) {
    return isResolvedNestedKey(key) ? key.quotedSegments : extractQuotedSegments(key.raw)
}

function validateJSONPathPart(part, quoted) {
    if (quoted) {
        return
    }
    if (!part) {
        throw new Error('Invalid JSON path part')
    }
    const idx = parseCanonicalIndex(part)
    if (!isNaN(idx)) {
        return
    }
    if (!jsonKeyPattern.test(part)) {
        throw new Error('Invalid JSON path part')
    }
}

const durationUnitMap = {
    s: 'seconds',
    m: 'minutes',
    h: 'hours',
    d: 'days',
}

function functionCallToSQL(fc, tz) {
    const resolveTz = (explicit) => explicit || tz || 'UTC'

    switch (fc.name) {
        case 'now':
            return 'NOW()'
        case 'today': {
            const timezone = resolveTz(fc.timezone)
            return `(NOW() AT TIME ZONE ${escapeParam(timezone)})::date`
        }
        case 'startOf': {
            const timezone = resolveTz(fc.timezone)
            const escapedTz = escapeParam(timezone)
            switch (fc.unit) {
                case 'day':
                    return `date_trunc('day', NOW() AT TIME ZONE ${escapedTz}) AT TIME ZONE ${escapedTz}`
                case 'week':
                    return `date_trunc('week', NOW() AT TIME ZONE ${escapedTz}) AT TIME ZONE ${escapedTz}`
                case 'month':
                    return `date_trunc('month', NOW() AT TIME ZONE ${escapedTz}) AT TIME ZONE ${escapedTz}`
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
                intervals.push(`INTERVAL '${value} ${sqlUnit}'`)
            }
            return `(NOW() - ${intervals.join(' - ')})`
        }
        default:
            throw new Error(`unsupported function: ${fc.name}`)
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

export function escapeParam(item) {
    if (item === null || item === undefined) {
        return 'NULL'
    }

    if (typeof item === 'string') {
        // escapeCharsMap uses C-style backslash escapes (\', \\, \n, ...), which
        // are only interpreted inside a PostgreSQL escape-string literal (E'...').
        // A plain '...' literal under standard_conforming_strings (the default)
        // treats backslashes literally, so a value containing a quote would
        // produce invalid SQL / allow injection. Use E'...' only when the value
        // actually needs an escape; plain values stay '...'.
        let body = ''
        let needsEscape = false
        for (const c of item) {
            if (escapeCharsMap[c] !== undefined) {
                body += escapeCharsMap[c]
                needsEscape = true
            } else {
                body += c
            }
        }
        return needsEscape ? `E'${body}'` : `'${body}'`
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

export function escapeIdentifier(name) {
    const escaped = name.replace(/"/g, '""')
    return `"${escaped}"`
}

function getIdentifier(column) {
    if (column.rawIdentifier) {
        return column.rawIdentifier
    }
    return escapeIdentifier(column.name)
}

function buildJSONBPath(identifier, pathParts, quoted) {
    if (pathParts.length === 0) {
        return identifier
    }
    let result = identifier
    for (let i = 0; i < pathParts.length; i++) {
        const part = pathParts[i]
        const isQuoted = i < quoted.length && quoted[i]
        const isLast = i === pathParts.length - 1
        if (!isQuoted) {
            const idx = parseCanonicalIndex(part)
            if (!isNaN(idx)) {
                result += isLast ? `->>${idx}` : `->${idx}`
                continue
            }
        }
        const escaped = escapeParam(part)
        result += isLast ? `->>${escaped}` : `->${escaped}`
    }
    return result
}

// Throws for a column on the value side that `columns` does not have. Without
// this check the name becomes a string in the SQL.
function checkValueColumns(expr, columns) {
    for (const name of valueColumnNames(expr)) {
        const key = parseColumnName(name)
        if (key === null) throw new FlyqlError(`unknown column: ${name}`)
        const { column, path, pathQuoted } = resolveColumn(key, columns)
        buildSelectExpr(getIdentifier(column), column, path, pathQuoted)
    }
}

function resolveRhsColumnRef(value, columns) {
    try {
        const key = parseKey(value)
        const resolved = resolveColumn(key, columns)
        const { column, path, pathQuoted } = resolved
        return buildSelectExpr(getIdentifier(column), column, path, pathQuoted)
    } catch {
        return null
    }
}

function buildJSONBPathRaw(identifier, pathParts, quoted) {
    if (pathParts.length === 0) {
        return identifier
    }
    let result = identifier
    for (let i = 0; i < pathParts.length; i++) {
        const part = pathParts[i]
        const isQuoted = i < quoted.length && quoted[i]
        if (!isQuoted) {
            const idx = parseCanonicalIndex(part)
            if (!isNaN(idx)) {
                result += `->${idx}`
                continue
            }
        }
        const escaped = escapeParam(part)
        result += `->${escaped}`
    }
    return result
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
            colRef = applyTransformerSQL(colRef, expr.key.transformers, 'postgresql', registry)
        }
        return `${colRef} ${expr.operator} ${sqlValue}`
    }

    let rhsRef = null
    if (expr.valueType === LiteralKind.COLUMN) {
        rhsRef = resolveRhsColumnRef(String(expr.value), columns)
    }

    if (rhsRef !== null) {
        let identifier = getIdentifier(column)
        if (expr.key.transformers.length) {
            validateTransformerChain(expr.key.transformers, registry)
            identifier = applyTransformerSQL(identifier, expr.key.transformers, 'postgresql', registry)
        }
        switch (expr.operator) {
            case Operator.REGEX:
                return `${identifier} ~ ${rhsRef}`
            case Operator.NOT_REGEX:
                return `${identifier} !~ ${rhsRef}`
            case Operator.LIKE:
                return `${identifier} LIKE ${rhsRef}`
            case Operator.NOT_LIKE:
                return `${identifier} NOT LIKE ${rhsRef}`
            case Operator.ILIKE:
                return `${identifier} ILIKE ${rhsRef}`
            case Operator.NOT_ILIKE:
                return `${identifier} NOT ILIKE ${rhsRef}`
            default:
                return `${identifier} ${expr.operator} ${rhsRef}`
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

    let identifier = getIdentifier(column)
    if (expr.key.transformers.length) {
        validateTransformerChain(expr.key.transformers, registry)
        identifier = applyTransformerSQL(identifier, expr.key.transformers, 'postgresql', registry)
    }

    switch (expr.operator) {
        case Operator.REGEX: {
            const value = escapeParam(String(expr.value))
            return `${identifier} ~ ${value}`
        }
        case Operator.NOT_REGEX: {
            const value = escapeParam(String(expr.value))
            return `${identifier} !~ ${value}`
        }
        case Operator.LIKE: {
            const value = escapeLikeParam(expr.value)
            return `${identifier} LIKE ${value}`
        }
        case Operator.NOT_LIKE: {
            const value = escapeLikeParam(expr.value)
            return `${identifier} NOT LIKE ${value}`
        }
        case Operator.ILIKE: {
            const value = escapeLikeParam(expr.value)
            return `${identifier} ILIKE ${value}`
        }
        case Operator.NOT_ILIKE: {
            const value = escapeLikeParam(expr.value)
            return `${identifier} NOT ILIKE ${value}`
        }
        case Operator.EQUALS:
        case Operator.NOT_EQUALS: {
            if (expr.valueType === LiteralKind.NULL) {
                return expr.operator === Operator.EQUALS ? `${identifier} IS NULL` : `${identifier} IS NOT NULL`
            }
            if (expr.valueType === LiteralKind.BOOLEAN) {
                const boolLiteral = expr.value ? 'TRUE' : 'FALSE'
                return `${identifier} ${expr.operator} ${boolLiteral}`
            }
            const escapedValue = escapeParam(expr.value)
            return `${identifier} ${expr.operator} ${escapedValue}`
        }
        default: {
            const value = escapeParam(expr.value)
            return `${identifier} ${expr.operator} ${value}`
        }
    }
}

const _LIKE_OPS_PG = new Set([Operator.LIKE, Operator.NOT_LIKE, Operator.ILIKE, Operator.NOT_ILIKE])

const JSONB_TYPE_OF_INPUT = {
    [Type.String]: 'string',
    [Type.Int]: 'number',
    [Type.Float]: 'number',
    [Type.Bool]: 'boolean',
}

function isNullComparison(expr) {
    return (
        expr.valueType === LiteralKind.NULL &&
        (expr.operator === Operator.EQUALS || expr.operator === Operator.NOT_EQUALS)
    )
}

// Returns the null test for a nested value. PostgreSQL gives NULL for a
// missing key, for an index after the end and for a JSON null.
function nullTestSQL(expr, leafExpr) {
    return expr.operator === Operator.EQUALS ? `${leafExpr} IS NULL` : `${leafExpr} IS NOT NULL`
}

function expressionToSQLSegmented(expr, columns) {
    const columnName = expr.key.segments[0]
    const column = getColumn(columns, columnName)
    if (!column) {
        throw new Error(`unknown column: ${columnName}`)
    }

    if (column.flyqlType() && column.flyqlType() !== Type.JSONString && !expr.key.transformers.length) {
        validateOperation(expr.value, column.flyqlType(), expr.operator)
    }

    const identifier = getIdentifier(column)
    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    const escapeValue = (v) => (_LIKE_OPS_PG.has(expr.operator) ? escapeLikeParam(v) : escapeParam(v))

    if (column.flyqlType() === Type.JSON || column.flyqlType() === Type.JSONString) {
        const castIdentifier = column.flyqlType() === Type.JSONString ? `(${identifier}::jsonb)` : identifier
        const jsonPath = expr.key.segments.slice(1)
        const allQuoted = quotedSegmentsOf(expr.key)
        const jsonPathQuoted = allQuoted.slice(1)
        for (let i = 0; i < jsonPath.length; i++) {
            validateJSONPathPart(jsonPath[i], jsonPathQuoted[i])
        }

        let pathExpr = buildJSONBPath(castIdentifier, jsonPath, jsonPathQuoted)
        if (hasTransformers) {
            pathExpr = applyTransformerSQL(pathExpr, expr.key.transformers, 'postgresql')
        }

        let rhsRef = null
        if (expr.valueType === LiteralKind.COLUMN) {
            rhsRef = resolveRhsColumnRef(String(expr.value), columns)
        }

        if (rhsRef !== null) {
            if (expr.operator === Operator.REGEX) return `${pathExpr} ~ ${rhsRef}`
            if (expr.operator === Operator.NOT_REGEX) return `${pathExpr} !~ ${rhsRef}`
            return `${pathExpr} ${expr.operator} ${rhsRef}`
        }

        if (isNullComparison(expr)) {
            return nullTestSQL(expr, pathExpr)
        }

        const value = escapeValue(expr.value)

        switch (true) {
            case expr.operator === Operator.REGEX:
                return `${pathExpr} ~ ${value}`
            case expr.operator === Operator.NOT_REGEX:
                return `${pathExpr} !~ ${value}`
            case Boolean(hasTransformers): {
                // The transformer reads the JSON value, so the type guard is
                // for the input of the first transformer and not for the type
                // of the right-hand value. The transformed expression has the
                // output type of the transformer and needs no cast.
                const comparison = `${pathExpr} ${expr.operator} ${value}`
                const jsonbType = JSONB_TYPE_OF_INPUT[getTransformerInputType(expr.key.transformers)]
                if (!jsonbType) return comparison
                const jsonbRaw = buildJSONBPathRaw(castIdentifier, jsonPath, jsonPathQuoted)
                return `(jsonb_typeof(${jsonbRaw}) = '${jsonbType}' AND ${comparison})`
            }
            case typeof expr.value === 'number' || typeof expr.value === 'bigint': {
                const jsonbRaw = buildJSONBPathRaw(castIdentifier, jsonPath, jsonPathQuoted)
                return `(jsonb_typeof(${jsonbRaw}) = 'number' AND (${pathExpr})::numeric ${expr.operator} ${value})`
            }
            case typeof expr.value === 'string': {
                const jsonbRaw = buildJSONBPathRaw(castIdentifier, jsonPath, jsonPathQuoted)
                return `(jsonb_typeof(${jsonbRaw}) = 'string' AND ${pathExpr} ${expr.operator} ${value})`
            }
            case typeof expr.value === 'boolean': {
                const jsonbRaw = buildJSONBPathRaw(castIdentifier, jsonPath, jsonPathQuoted)
                return `(jsonb_typeof(${jsonbRaw}) = 'boolean' AND (${pathExpr})::boolean ${expr.operator} ${value})`
            }
            default:
                return `${pathExpr} ${expr.operator} ${value}`
        }
    } else if (column.flyqlType() === Type.Map) {
        const mapKey = expr.key.segments.slice(1).join('.')
        const escapedMapKey = escapeParam(mapKey)
        let rhsRef = null
        if (expr.valueType === LiteralKind.COLUMN) {
            rhsRef = resolveRhsColumnRef(String(expr.value), columns)
        }
        const value = rhsRef !== null ? rhsRef : escapeValue(expr.value)
        let accessExpr = `${identifier}->${escapedMapKey}`
        if (hasTransformers) {
            accessExpr = applyTransformerSQL(accessExpr, expr.key.transformers, 'postgresql')
        }

        if (isNullComparison(expr)) {
            return nullTestSQL(expr, accessExpr)
        }
        switch (expr.operator) {
            case Operator.REGEX:
                return `${accessExpr} ~ ${value}`
            case Operator.NOT_REGEX:
                return `${accessExpr} !~ ${value}`
            default:
                return `${accessExpr} ${expr.operator} ${value}`
        }
    } else if (column.flyqlType() === Type.Array) {
        const arrayIndexStr = expr.key.segments.slice(1).join('.')
        const arrayIndex = parseArrayIndex(arrayIndexStr)
        if (isNaN(arrayIndex)) {
            throw new Error(`invalid array index, expected number: ${arrayIndexStr}`)
        }
        let rhsRef = null
        if (expr.valueType === LiteralKind.COLUMN) {
            rhsRef = resolveRhsColumnRef(String(expr.value), columns)
        }
        const value = rhsRef !== null ? rhsRef : escapeValue(expr.value)
        const pgIndex = arrayIndex + 1
        let accessExpr = `${identifier}[${pgIndex}]`
        if (hasTransformers) {
            accessExpr = applyTransformerSQL(accessExpr, expr.key.transformers, 'postgresql')
        }

        if (isNullComparison(expr)) {
            return nullTestSQL(expr, accessExpr)
        }
        switch (expr.operator) {
            case Operator.REGEX:
                return `${accessExpr} ~ ${value}`
            case Operator.NOT_REGEX:
                return `${accessExpr} !~ ${value}`
            default:
                return `${accessExpr} ${expr.operator} ${value}`
        }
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
        return isNotIn ? 'TRUE' : 'FALSE'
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
        valueParts.push(rhsRef !== null ? rhsRef : escapeParam(expr.values[i]))
    }
    const valuesSQL = valueParts.join(', ')

    const sqlOp = isNotIn ? 'NOT IN' : 'IN'

    let identifier = getIdentifier(column)

    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    if (expr.key.isSegmented) {
        if (column.flyqlType() === Type.JSON || column.flyqlType() === Type.JSONString) {
            const castIdentifier = column.flyqlType() === Type.JSONString ? `(${identifier}::jsonb)` : identifier
            const jsonPath = expr.key.segments.slice(1)
            const allQuoted = quotedSegmentsOf(expr.key)
            const jsonPathQuoted = allQuoted.slice(1)
            for (let i = 0; i < jsonPath.length; i++) {
                validateJSONPathPart(jsonPath[i], jsonPathQuoted[i])
            }
            let pathExpr = buildJSONBPath(castIdentifier, jsonPath, jsonPathQuoted)
            if (hasTransformers) {
                pathExpr = applyTransformerSQL(pathExpr, expr.key.transformers, 'postgresql')
            }
            return `${pathExpr} ${sqlOp} (${valuesSQL})`
        } else if (column.flyqlType() === Type.Map) {
            const mapKey = expr.key.segments.slice(1).join('.')
            const escapedMapKey = escapeParam(mapKey)
            let leafExpr = `${identifier}->${escapedMapKey}`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'postgresql')
            }
            return `${leafExpr} ${sqlOp} (${valuesSQL})`
        } else if (column.flyqlType() === Type.Array) {
            const arrayIndexStr = expr.key.segments.slice(1).join('.')
            const arrayIndex = parseArrayIndex(arrayIndexStr)
            if (isNaN(arrayIndex)) {
                throw new Error(`invalid array index, expected number: ${arrayIndexStr}`)
            }
            let leafExpr = `${identifier}[${arrayIndex + 1}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'postgresql')
            }
            return `${leafExpr} ${sqlOp} (${valuesSQL})`
        } else {
            throw new Error('path search for unsupported column type')
        }
    }

    if (hasTransformers) {
        identifier = applyTransformerSQL(identifier, expr.key.transformers, 'postgresql')
    }

    return `${identifier} ${sqlOp} (${valuesSQL})`
}

function truthyExpressionToSQL(expr, columns) {
    const columnName = expr.key.segments[0]
    const column = getColumn(columns, columnName)
    if (!column) {
        throw new Error(`unknown column: ${columnName}`)
    }

    const identifier = getIdentifier(column)

    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    if (expr.key.isSegmented) {
        if (column.flyqlType() === Type.JSON || column.flyqlType() === Type.JSONString) {
            const castIdentifier = column.flyqlType() === Type.JSONString ? `(${identifier}::jsonb)` : identifier
            const jsonPath = expr.key.segments.slice(1)
            const allQuoted = quotedSegmentsOf(expr.key)
            const jsonPathQuoted = allQuoted.slice(1)
            for (let i = 0; i < jsonPath.length; i++) {
                validateJSONPathPart(jsonPath[i], jsonPathQuoted[i])
            }
            let pathExpr = buildJSONBPath(castIdentifier, jsonPath, jsonPathQuoted)
            if (hasTransformers) {
                pathExpr = applyTransformerSQL(pathExpr, expr.key.transformers, 'postgresql')
            }
            return truthySQL(pathExpr, getTransformerOutputType(expr.key.transformers))
        } else if (column.flyqlType() === Type.Map) {
            const mapKey = expr.key.segments.slice(1).join('.')
            const escapedMapKey = escapeParam(mapKey)
            let leafExpr = `${identifier}->${escapedMapKey}`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'postgresql')
            }
            return `(${identifier} ? ${escapedMapKey} AND ${truthyValueSQL(leafExpr, getTransformerOutputType(expr.key.transformers))})`
        } else if (column.flyqlType() === Type.Array) {
            const arrayIndexStr = expr.key.segments.slice(1).join('.')
            const arrayIndex = parseArrayIndex(arrayIndexStr)
            if (isNaN(arrayIndex)) {
                throw new Error(`invalid array index, expected number: ${arrayIndexStr}`)
            }
            const pgIndex = arrayIndex + 1
            let leafExpr = `${identifier}[${pgIndex}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'postgresql')
            }
            return `(array_length(${identifier}, 1) >= ${pgIndex} AND ${truthyValueSQL(leafExpr, getTransformerOutputType(expr.key.transformers))})`
        } else {
            throw new Error('path search for unsupported column type')
        }
    }

    if (hasTransformers) {
        const colRef = applyTransformerSQL(identifier, expr.key.transformers, 'postgresql')
        // The transformer chain sets the type of the value.
        return truthySQL(colRef, getTransformerOutputType(expr.key.transformers))
    }

    if (column.flyqlType() === Type.JSONString) {
        return `(${identifier} IS NOT NULL AND ${identifier} != '' AND CASE jsonb_typeof(${identifier}::jsonb) WHEN 'array' THEN jsonb_array_length(${identifier}::jsonb) > 0 WHEN 'object' THEN ${identifier}::jsonb != '{}'::jsonb ELSE false END)`
    }

    switch (column.flyqlType()) {
        case Type.Bool:
            return identifier
        case Type.String:
            return `(${identifier} IS NOT NULL AND ${identifier} != '')`
        case Type.Int:
        case Type.Float:
            return `(${identifier} IS NOT NULL AND ${identifier} != 0)`
        case Type.Date:
            return `(${identifier} IS NOT NULL)`
        default:
            return `(${identifier} IS NOT NULL)`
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

    const identifier = getIdentifier(column)

    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    if (expr.key.isSegmented) {
        if (column.flyqlType() === Type.JSON || column.flyqlType() === Type.JSONString) {
            const castIdentifier = column.flyqlType() === Type.JSONString ? `(${identifier}::jsonb)` : identifier
            const jsonPath = expr.key.segments.slice(1)
            const allQuoted = quotedSegmentsOf(expr.key)
            const jsonPathQuoted = allQuoted.slice(1)
            for (let i = 0; i < jsonPath.length; i++) {
                validateJSONPathPart(jsonPath[i], jsonPathQuoted[i])
            }
            let pathExpr = buildJSONBPath(castIdentifier, jsonPath, jsonPathQuoted)
            if (hasTransformers) {
                pathExpr = applyTransformerSQL(pathExpr, expr.key.transformers, 'postgresql')
            }
            return falsySQL(pathExpr, getTransformerOutputType(expr.key.transformers))
        } else if (column.flyqlType() === Type.Map) {
            const mapKey = expr.key.segments.slice(1).join('.')
            const escapedMapKey = escapeParam(mapKey)
            let leafExpr = `${identifier}->${escapedMapKey}`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'postgresql')
            }
            return `(NOT (${identifier} ? ${escapedMapKey}) OR ${falsyChainValueSQL(leafExpr, expr.key.transformers)})`
        } else if (column.flyqlType() === Type.Array) {
            const arrayIndexStr = expr.key.segments.slice(1).join('.')
            const arrayIndex = parseArrayIndex(arrayIndexStr)
            if (isNaN(arrayIndex)) {
                throw new Error(`invalid array index, expected number: ${arrayIndexStr}`)
            }
            const pgIndex = arrayIndex + 1
            let leafExpr = `${identifier}[${pgIndex}]`
            if (hasTransformers) {
                leafExpr = applyTransformerSQL(leafExpr, expr.key.transformers, 'postgresql')
            }
            return `(array_length(${identifier}, 1) < ${pgIndex} OR ${falsyChainValueSQL(leafExpr, expr.key.transformers)})`
        } else {
            throw new Error('path search for unsupported column type')
        }
    }

    if (hasTransformers) {
        const colRef = applyTransformerSQL(identifier, expr.key.transformers, 'postgresql')
        return falsySQL(colRef, getTransformerOutputType(expr.key.transformers))
    }

    if (column.flyqlType() === Type.JSONString) {
        return `(${identifier} IS NULL OR ${identifier} = '' OR CASE jsonb_typeof(${identifier}::jsonb) WHEN 'array' THEN jsonb_array_length(${identifier}::jsonb) = 0 WHEN 'object' THEN ${identifier}::jsonb = '{}'::jsonb ELSE true END)`
    }

    switch (column.flyqlType()) {
        case Type.Bool:
            return `NOT ${identifier}`
        case Type.String:
            return `(${identifier} IS NULL OR ${identifier} = '')`
        case Type.Int:
        case Type.Float:
            return `(${identifier} IS NULL OR ${identifier} = 0)`
        case Type.Date:
            return `(${identifier} IS NULL)`
        default:
            return `(${identifier} IS NULL)`
    }
}

function hasExpressionToSQL(expr, columns) {
    const isNotHas = expr.operator === Operator.NOT_HAS
    const columnName = expr.key.segments[0]
    const column = getColumn(columns, columnName)
    if (!column) {
        throw new Error(`unknown column: ${columnName}`)
    }

    let identifier = getIdentifier(column)
    let rhsRef = null
    if (expr.valueType === LiteralKind.COLUMN) {
        rhsRef = resolveRhsColumnRef(String(expr.value), columns)
    }
    const value = rhsRef !== null ? rhsRef : escapeParam(expr.value)

    const hasTransformers = expr.key.transformers && expr.key.transformers.length

    if (expr.key.isSegmented) {
        if (column.flyqlType() === Type.JSON || column.flyqlType() === Type.JSONString) {
            const castIdentifier = column.flyqlType() === Type.JSONString ? `(${identifier}::jsonb)` : identifier
            const jsonPath = expr.key.segments.slice(1)
            const allQuoted = quotedSegmentsOf(expr.key)
            const jsonPathQuoted = allQuoted.slice(1)
            for (let i = 0; i < jsonPath.length; i++) {
                validateJSONPathPart(jsonPath[i], jsonPathQuoted[i])
            }
            let pathExpr = buildJSONBPath(castIdentifier, jsonPath, jsonPathQuoted)
            if (hasTransformers) {
                pathExpr = applyTransformerSQL(pathExpr, expr.key.transformers, 'postgresql')
            }
            if (isNotHas) {
                return `position(${value} in ${pathExpr}) = 0`
            }
            return `position(${value} in ${pathExpr}) > 0`
        } else if (column.flyqlType() === Type.Map) {
            const mapKey = expr.key.segments.slice(1).join('.')
            const escapedMapKey = escapeParam(mapKey)
            let accessExpr = `${identifier}->${escapedMapKey}`
            if (hasTransformers) {
                accessExpr = applyTransformerSQL(accessExpr, expr.key.transformers, 'postgresql')
            }
            if (isNotHas) {
                return `position(${value} in ${accessExpr}) = 0`
            }
            return `position(${value} in ${accessExpr}) > 0`
        } else if (column.flyqlType() === Type.Array) {
            const arrayIndexStr = expr.key.segments.slice(1).join('.')
            const arrayIndex = parseArrayIndex(arrayIndexStr)
            if (isNaN(arrayIndex)) {
                throw new Error(`invalid array index, expected number: ${arrayIndexStr}`)
            }
            const pgIndex = arrayIndex + 1
            let accessExpr = `${identifier}[${pgIndex}]`
            if (hasTransformers) {
                accessExpr = applyTransformerSQL(accessExpr, expr.key.transformers, 'postgresql')
            }
            if (isNotHas) {
                return `position(${value} in ${accessExpr}) = 0`
            }
            return `position(${value} in ${accessExpr}) > 0`
        } else {
            throw new Error('path search for unsupported column type')
        }
    }

    if (hasTransformers) {
        identifier = applyTransformerSQL(identifier, expr.key.transformers, 'postgresql')
    }

    let isArrayResult = column.flyqlType() === Type.Array
    if (expr.key.transformers && expr.key.transformers.length) {
        const reg = defaultRegistry()
        const lastT = reg.get(expr.key.transformers[expr.key.transformers.length - 1].name)
        if (lastT && lastT.outputType === 'array') isArrayResult = true
    }

    if (isArrayResult) {
        if (isNotHas) {
            return `NOT (${value} = ANY(${identifier}))`
        }
        return `${value} = ANY(${identifier})`
    }

    if (column.flyqlType() === Type.JSON || column.flyqlType() === Type.JSONString) {
        const castIdentifier = column.flyqlType() === Type.JSONString ? `(${identifier}::jsonb)` : identifier
        if (isNotHas) {
            return `NOT (${castIdentifier} ? ${value})`
        }
        return `${castIdentifier} ? ${value}`
    }

    if (column.flyqlType() === Type.Map) {
        if (isNotHas) {
            return `NOT (${identifier} ? ${value})`
        }
        return `${identifier} ? ${value}`
    }

    if (column.flyqlType() === Type.String) {
        if (isNotHas) {
            return `(${identifier} IS NULL OR position(${value} in ${identifier}) = 0)`
        }
        return `position(${value} in ${identifier}) > 0`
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
        const sqlBoolOp = boolOpToSQL[parentOp]
        if (format && (leftSQL.includes('\n') || rightSQL.includes('\n') || leftOp || rightOp)) {
            text = `${leftSQL}\n${sqlBoolOp} ${rightSQL}`
        } else {
            text = `${leftSQL} ${sqlBoolOp} ${rightSQL}`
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
    if (!root) {
        return ''
    }
    // The nested columns are expanded one time here, not for each expression.
    const expandedColumns = expandColumns(columns)
    new TransformerBudget('postgresql', registry).addTree(root, expandedColumns)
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
            const allQuoted = extractQuotedSegments(key.raw)
            return { column: col, path: segments.slice(i), pathQuoted: allQuoted.slice(i) }
        }
    }
    throw new Error(`unknown column: ${key.raw}`)
}

function buildSelectExpr(identifier, column, path, pathQuoted) {
    if (path.length === 0) {
        return identifier
    }

    if (column.flyqlType() === Type.JSON || column.flyqlType() === Type.JSONString) {
        const castIdentifier = column.flyqlType() === Type.JSONString ? `(${identifier}::jsonb)` : identifier
        for (let i = 0; i < path.length; i++) {
            validateJSONPathPart(path[i], pathQuoted[i])
        }
        return buildJSONBPathRaw(castIdentifier, path, pathQuoted)
    }

    if (column.flyqlType() === Type.Map) {
        const mapKey = path.join('.')
        const escapedKey = escapeParam(mapKey)
        return `${identifier}->${escapedKey}`
    }

    if (column.flyqlType() === Type.Array) {
        const indexStr = path.join('.')
        const index = parseArrayIndex(indexStr)
        if (isNaN(index)) {
            throw new Error(`invalid array index, expected number: ${indexStr}`)
        }
        return `${identifier}[${index + 1}]`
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
    const budget = new TransformerBudget('postgresql', registry)

    for (const parsed of parsedCols) {
        const key = parsed.key
        key.transformers = parsed.transformers
        const { column, path, pathQuoted } = resolveColumn(key, expandedColumns)

        const identifier = getIdentifier(column)
        let sqlExpr = buildSelectExpr(identifier, column, path, pathQuoted)
        if (key.transformers.length) {
            validateTransformerChain(key.transformers, registry)
            if (path.length > 0 && (column.flyqlType() === Type.JSON || column.flyqlType() === Type.JSONString)) {
                sqlExpr = `(${sqlExpr})::text`
            }
            budget.add(codePointLength(sqlExpr), key.transformers)
            sqlExpr = applyTransformerSQL(sqlExpr, key.transformers, 'postgresql', registry)
        }

        let alias = parsed.alias
        if (alias) {
            sqlExpr = `${sqlExpr} AS ${escapeIdentifier(alias)}`
        } else if (path.length > 0) {
            // The name has no transformer part, so a "|" here is in a
            // quoted segment and belongs to the name.
            alias = key.raw
            sqlExpr = `${sqlExpr} AS ${escapeIdentifier(alias)}`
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
