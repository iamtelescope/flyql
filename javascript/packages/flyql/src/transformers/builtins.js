import { Type } from '../flyql_type.js'
import { ArgSpec, Transformer, sqlStringLiteral } from './base.js'

export class UpperTransformer extends Transformer {
    get name() {
        return 'upper'
    }

    get inputType() {
        return Type.String
    }

    get outputType() {
        return Type.String
    }

    get description() {
        return 'Convert the string to uppercase.'
    }

    sql(dialect, columnRef) {
        if (dialect === 'clickhouse') {
            return `upper(${columnRef})`
        }
        return `UPPER(${columnRef})`
    }

    apply(value) {
        return String(value).toUpperCase()
    }
}

export class LowerTransformer extends Transformer {
    get name() {
        return 'lower'
    }

    get inputType() {
        return Type.String
    }

    get outputType() {
        return Type.String
    }

    get description() {
        return 'Convert the string to lowercase.'
    }

    sql(dialect, columnRef) {
        if (dialect === 'clickhouse') {
            return `lower(${columnRef})`
        }
        return `LOWER(${columnRef})`
    }

    apply(value) {
        return String(value).toLowerCase()
    }
}

export class SplitTransformer extends Transformer {
    get name() {
        return 'split'
    }

    get inputType() {
        return Type.String
    }

    get outputType() {
        return Type.Array
    }

    get argSchema() {
        return [new ArgSpec(Type.String, false)]
    }

    get description() {
        return 'Split the string into an array by a delimiter.'
    }

    sql(dialect, columnRef, args = []) {
        const delimiter = args[0] || ','
        const escaped = sqlStringLiteral(dialect, delimiter)
        if (dialect === 'clickhouse') {
            if (delimiter.length === 1) {
                return `splitByChar(${escaped}, ${columnRef})`
            }
            return `splitByString(${escaped}, ${columnRef})`
        }
        if (dialect === 'starrocks') {
            return `SPLIT(${columnRef}, ${escaped})`
        }
        return `STRING_TO_ARRAY(${columnRef}, ${escaped})`
    }

    apply(value, args = []) {
        const delimiter = args[0] || ','
        return String(value).split(delimiter)
    }
}

export class LenTransformer extends Transformer {
    get name() {
        return 'len'
    }

    get inputType() {
        return Type.String
    }

    get outputType() {
        return Type.Int
    }

    get description() {
        return 'Return the length of the string.'
    }

    sql(dialect, columnRef) {
        if (dialect === 'clickhouse') {
            return `length(${columnRef})`
        }
        return `LENGTH(${columnRef})`
    }

    apply(value) {
        return String(value).length
    }
}

// The text of an integer and of a decimal number, for the casts. The same
// rules in the three languages and in the SQL of PostgreSQL and StarRocks.
// Without the `m` flag, `$` is only the end of the text: a trailing newline
// does not match.
const CAST_INT_RE = /^[+-]?[0-9]+$/
const CAST_FLOAT_RE = /^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$/

// The same patterns as SQL text. They have no backslash, so a database that
// reads backslash escapes in a string literal gets the same pattern. The
// PostgreSQL pattern for a float has an exponent of 4 digits at most: the
// guard casts the text to numeric, and a larger exponent stops that cast.
const CAST_INT_PATTERN = '^[+-]?[0-9]+$'
const CAST_FLOAT_PATTERN = '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$'
const CAST_FLOAT_PATTERN_PG = '^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]{1,4})?$'

const INT64_MIN = -(2n ** 63n)
const INT64_MAX = 2n ** 63n - 1n
const SAFE_MIN = BigInt(Number.MIN_SAFE_INTEGER)
const SAFE_MAX = BigInt(Number.MAX_SAFE_INTEGER)

// An integer in the range of Int64, in the form that the parser gives to an
// integer literal: a number in the safe integer range, a BigInt out of it.
function int64Value(n) {
    if (n < INT64_MIN || n > INT64_MAX) return null
    if (n >= SAFE_MIN && n <= SAFE_MAX) return Number(n)
    return n
}

/**
 * Convert a value to an integer with the rules of the `int` transformer.
 * Returns null for a value that is not an integer in the range of Int64:
 * text that is not only an optional sign and digits, a number with a
 * fraction, a boolean. An integer out of the safe integer range is a BigInt,
 * as an integer literal of the parser, so it stays exact.
 */
export function castToInt(value) {
    if (typeof value === 'bigint') return int64Value(value)
    if (typeof value === 'number') {
        if (!Number.isInteger(value)) return null
        return int64Value(BigInt(value))
    }
    if (typeof value === 'string') {
        if (!CAST_INT_RE.test(value)) return null
        return int64Value(BigInt(value))
    }
    return null
}

/**
 * Convert a value to a float with the rules of the `float` transformer.
 * Returns null for a value that is not a finite number.
 */
export function castToFloat(value) {
    let f
    if (typeof value === 'number') {
        f = value
    } else if (typeof value === 'bigint') {
        f = Number(value)
    } else if (typeof value === 'string') {
        if (!CAST_FLOAT_RE.test(value)) return null
        f = Number(value)
    } else {
        return null
    }
    return Number.isFinite(f) ? f : null
}

function castIntSQL(dialect, columnRef) {
    if (dialect === 'clickhouse') {
        return `accurateCastOrNull(${columnRef}, 'Int64')`
    }
    if (dialect === 'starrocks') {
        const text = `CAST(${columnRef} AS VARCHAR)`
        return `(CASE WHEN regexp(${text}, '${CAST_INT_PATTERN}') THEN CAST(${text} AS BIGINT) END)`
    }
    const text = `(${columnRef})::text`
    return (
        `(CASE WHEN ${text} ~ '${CAST_INT_PATTERN}' THEN CASE WHEN ${text}::numeric ` +
        `BETWEEN -9223372036854775808 AND 9223372036854775807 THEN ${text}::bigint END END)`
    )
}

function castFloatSQL(dialect, columnRef) {
    if (dialect === 'clickhouse') {
        const cast = `accurateCastOrNull(${columnRef}, 'Float64')`
        return `if(isFinite(${cast}), ${cast}, NULL)`
    }
    if (dialect === 'starrocks') {
        const text = `CAST(${columnRef} AS VARCHAR)`
        return (
            `(CASE WHEN regexp(${text}, '${CAST_FLOAT_PATTERN}') AND abs(CAST(${text} AS DOUBLE)) ` +
            `<= 1.7976931348623157E308 THEN CAST(${text} AS DOUBLE) END)`
        )
    }
    const text = `(${columnRef})::text`
    return (
        `(CASE WHEN ${text} ~ '${CAST_FLOAT_PATTERN_PG}' THEN CASE WHEN abs(${text}::numeric) < 1e-307 ` +
        `THEN 0::double precision WHEN abs(${text}::numeric) <= 1.7976931348623157e308 ` +
        `THEN ${text}::double precision END END)`
    )
}

// Casts a value to an integer. A value that is not an integer gives null:
// text with a fraction, text that is not a number, a number out of the range
// of a 64-bit integer.
export class IntTransformer extends Transformer {
    get name() {
        return 'int'
    }

    get inputType() {
        return Type.Any
    }

    get outputType() {
        return Type.Int
    }

    get description() {
        return 'Convert the value to an integer. A value that is not an integer gives null.'
    }

    sql(dialect, columnRef) {
        return castIntSQL(dialect, columnRef)
    }

    apply(value) {
        return castToInt(value)
    }
}

// The transformer int with the name toint.
export class ToIntTransformer extends IntTransformer {
    get name() {
        return 'toint'
    }

    get description() {
        return 'The same as `int`.'
    }

    get aliasOf() {
        return 'int'
    }
}

// Casts a value to a float. A value that is not a finite number gives null.
export class FloatTransformer extends Transformer {
    get name() {
        return 'float'
    }

    get inputType() {
        return Type.Any
    }

    get outputType() {
        return Type.Float
    }

    get description() {
        return 'Convert the value to a float. A value that is not a number gives null.'
    }

    sql(dialect, columnRef) {
        return castFloatSQL(dialect, columnRef)
    }

    apply(value) {
        return castToFloat(value)
    }
}

// The transformer float with the name tofloat.
export class ToFloatTransformer extends FloatTransformer {
    get name() {
        return 'tofloat'
    }

    get description() {
        return 'The same as `float`.'
    }

    get aliasOf() {
        return 'float'
    }
}
