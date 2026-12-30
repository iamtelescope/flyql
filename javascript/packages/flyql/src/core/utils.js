import { LiteralKind } from '../literal/literal_kind.js'

export function isNumeric(str) {
    if (typeof str != 'string') return false
    return !isNaN(str) && !isNaN(parseFloat(str))
}

const integerPattern = /^-?\d+$/

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const DATE_LITERAL_RE =
    /^([0-9]{4})-([0-9]{2})-([0-9]{2})(?:T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]{1,9})?(?:Z|[+-]([0-9]{2}):?([0-9]{2}))?)?$/

/**
 * Report if `text` is a correct ISO-8601 date or datetime: the form of a date
 * without quotes. The same rule in the three languages.
 */
export function isDateLiteral(text) {
    const match = DATE_LITERAL_RE.exec(text)
    if (!match) return false
    const [year, month, day, hour, minute, second, tzHour, tzMinute] = match.slice(1).map((part) => Number(part || 0))
    if (year < 1 || month < 1 || month > 12) return false
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
    const days = month === 2 && leap ? 29 : DAYS_IN_MONTH[month - 1]
    return day >= 1 && day <= days && hour <= 23 && minute <= 59 && second <= 59 && tzHour <= 23 && tzMinute <= 59
}

export function convertUnquotedValue(value) {
    if (typeof value !== 'string') return [value, null]

    if (value === '') return [value, LiteralKind.COLUMN]

    if (integerPattern.test(value)) {
        const n = BigInt(value)
        if (n >= BigInt(Number.MIN_SAFE_INTEGER) && n <= BigInt(Number.MAX_SAFE_INTEGER)) {
            return [Number(n), LiteralKind.INTEGER]
        }
        return [n, LiteralKind.BIGINT]
    }

    // Use Number() (not parseFloat) so partial matches like "2023-01-01" are rejected
    const n = Number(value)
    if (!isNaN(n)) {
        return [n, LiteralKind.FLOAT]
    }

    if (isDateLiteral(value)) return [value, LiteralKind.DATE]

    return [value, LiteralKind.COLUMN]
}
