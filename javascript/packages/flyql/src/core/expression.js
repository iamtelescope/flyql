import { convertUnquotedValue } from './utils.js'
import { FlyqlError } from './exceptions.js'
import { VALID_KEY_VALUE_OPERATORS, Operator } from './constants.js'
import { LiteralKind } from '../literal/literal_kind.js'
import { Parameter } from './parameter.js'

export { Parameter }

export const DURATION_UNITS = ['s', 'm', 'h', 'd', 'w']
// The largest number of one duration unit. A larger number overflows the
// interval types of the databases, and in Go the week conversion.
export const MAX_DURATION_VALUE = 999_999_999
// The longest duration, in seconds (approximately 31 years). It applies to
// one duration and to the total of the durations of one ago() call. With
// this limit, "now minus the duration" is in the date range of ClickHouse,
// PostgreSQL and StarRocks.
export const MAX_DURATION_SECONDS = 999_999_999
export const DURATION_UNIT_SECONDS = Object.freeze({ s: 1, m: 60, h: 3_600, d: 86_400, w: 604_800 })

export function durationTooLargeMessage(text) {
    return `duration ${text} is too large — the limit is ${MAX_DURATION_SECONDS} seconds in total`
}

// Validates `duration` and returns its length in seconds (not negative).
function durationSeconds(duration) {
    const value = duration == null ? undefined : duration.value
    const unit = duration == null ? undefined : duration.unit
    if (typeof value !== 'number' || !Number.isInteger(value) || Math.abs(value) > MAX_DURATION_VALUE) {
        throw new FlyqlError(`invalid duration value: ${String(value)}`)
    }
    if (typeof unit !== 'string' || !DURATION_UNITS.includes(unit)) {
        throw new FlyqlError(`invalid duration unit: ${String(unit)}`)
    }
    const seconds = Math.abs(value) * DURATION_UNIT_SECONDS[unit]
    if (seconds > MAX_DURATION_SECONDS) {
        throw new FlyqlError(durationTooLargeMessage(`'${value}${unit}'`))
    }
    return seconds
}

/**
 * Throws a FlyqlError if `duration` is not safe to put into SQL.
 *
 * The value must be an integer number (not a string, a boolean or a bigint)
 * between -MAX_DURATION_VALUE and MAX_DURATION_VALUE, the unit one of
 * DURATION_UNITS, and the duration not longer than MAX_DURATION_SECONDS.
 */
export function validateDuration(duration) {
    durationSeconds(duration)
}

/**
 * Throws a FlyqlError if the durations of one ago() call are not safe.
 *
 * Each duration must be valid (see validateDuration) and their total must
 * not be longer than MAX_DURATION_SECONDS. The SQL generators call this
 * again before they write an interval, because a Duration object can change
 * after its construction.
 */
export function validateDurations(durations) {
    let total = 0
    for (const duration of durations) {
        total += durationSeconds(duration)
    }
    if (total > MAX_DURATION_SECONDS) {
        throw new FlyqlError(durationTooLargeMessage('of ago()'))
    }
}

export class Duration {
    constructor(value, unit) {
        this.value = value
        this.unit = unit
        validateDuration(this)
    }
}

export class FunctionCall {
    constructor(name, durationArgs = [], unit = '', timezone = '') {
        this.name = name
        this.durationArgs = durationArgs
        this.unit = unit
        this.timezone = timezone
        this.parameterArgs = []
    }
}

export class Expression {
    constructor(
        key,
        operator,
        value,
        valueIsString = null,
        values = null,
        valuesType = null,
        valuesTypes = null,
        valueType = undefined,
        range = null,
        operatorRange = null,
        valueRange = null,
        valueRanges = null,
    ) {
        if (operator !== Operator.TRUTHY && !VALID_KEY_VALUE_OPERATORS.includes(operator)) {
            throw new FlyqlError(`invalid operator: ${operator}`)
        }

        if (!key.segments || key.segments.length === 0) {
            throw new FlyqlError('empty key')
        }

        this.key = key
        this.operator = operator
        this.values = values
        this.valuesType = valuesType
        this.valuesTypes = valuesTypes
        this.range = range
        this.operatorRange = operatorRange
        this.valueRange = valueRange
        this.valueRanges = valueRanges

        if (valueType !== undefined) {
            this.value = value
            this.valueType = valueType
        } else if (operator === Operator.TRUTHY) {
            this.value = ''
            this.valueType = LiteralKind.STRING
        } else if (operator === Operator.IN || operator === Operator.NOT_IN) {
            this.value = ''
            this.valueType = null
        } else if (valueIsString === false) {
            const [convertedValue, detectedType] = convertUnquotedValue(value)
            this.value = convertedValue
            this.valueType = detectedType
        } else if (valueIsString === true) {
            this.value = value
            this.valueType = LiteralKind.STRING
        } else {
            const [convertedValue, detectedType] = convertUnquotedValue(value)
            this.value = convertedValue
            this.valueType = detectedType
        }
    }

    toString() {
        if (this.valueType === LiteralKind.CONSTANT) return String(Boolean(this.value))
        if (this.operator === Operator.IN || this.operator === Operator.NOT_IN) {
            if (this.value instanceof Parameter) {
                return `${this.key.raw} ${this.operator} $${this.value.name}`
            }
            const valuesStr = this.values ? this.values.join(', ') : ''
            return `${this.key.raw} ${this.operator} [${valuesStr}]`
        }
        return `${this.key.raw}${this.operator}${this.value}`
    }
}

/**
 * The names of the columns on the value side of a condition: the value, and
 * the elements of a list.
 */
export function valueColumnNames(expr) {
    if (expr.operator === Operator.TRUTHY) return []
    const names = expr.valueType === LiteralKind.COLUMN ? [String(expr.value)] : []
    const values = expr.values || []
    values.forEach((value, i) => {
        if (expr.valuesTypes?.[i] === LiteralKind.COLUMN) names.push(String(value))
    })
    return names
}
