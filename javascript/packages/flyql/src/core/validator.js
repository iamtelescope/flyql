import { LiteralKind } from '../literal/literal_kind.js'
import { Type, typePermitsUnknownChildren } from '../flyql_type.js'
import { Range } from './range.js'
import { ownValue } from './column.js'
import { Operator } from './constants.js'
import { defaultRegistry } from '../transformers/registry.js'

import {
    CODE_ARG_COUNT,
    CODE_ARG_TYPE,
    CODE_CHAIN_TYPE,
    CODE_INVALID_AST,
    CODE_INVALID_COLUMN_VALUE,
    CODE_INVALID_DATETIME_LITERAL,
    CODE_INVALID_NUMBER_LITERAL,
    CODE_INVALID_REGEX,
    CODE_NUMBER_FOR_TEXT_VALUE,
    CODE_RENDERER_ARG_COUNT,
    CODE_RENDERER_ARG_TYPE,
    CODE_UNKNOWN_COLUMN,
    CODE_UNKNOWN_COLUMN_VALUE,
    CODE_UNKNOWN_PARAMETER,
    CODE_UNKNOWN_RENDERER,
    CODE_UNKNOWN_TRANSFORMER,
    CODE_UNKNOWN_TRANSFORMER_ARG_COLUMN,
    CODE_VALUE_NOT_ALLOWED,
    ErrorEntry,
    VALIDATOR_REGISTRY,
} from '../errors_generated.js'
import { resolveRegexEngine } from '../matcher/regex_engine.js'
import { parameters } from '../bind.js'
export {
    CODE_ARG_COUNT,
    CODE_ARG_TYPE,
    CODE_CHAIN_TYPE,
    CODE_INVALID_AST,
    CODE_INVALID_COLUMN_VALUE,
    CODE_INVALID_DATETIME_LITERAL,
    CODE_INVALID_NUMBER_LITERAL,
    CODE_INVALID_REGEX,
    CODE_NUMBER_FOR_TEXT_VALUE,
    CODE_RENDERER_ARG_COUNT,
    CODE_RENDERER_ARG_TYPE,
    CODE_UNKNOWN_COLUMN,
    CODE_UNKNOWN_COLUMN_VALUE,
    CODE_UNKNOWN_PARAMETER,
    CODE_UNKNOWN_RENDERER,
    CODE_UNKNOWN_TRANSFORMER,
    CODE_UNKNOWN_TRANSFORMER_ARG_COLUMN,
    CODE_VALUE_NOT_ALLOWED,
    ErrorEntry,
}

const VALID_COLUMN_NAME_RE = /^[\p{L}\p{Nd}_.:/@|-]+$/u

// Lenient iso8601 matcher — parity with matcher's _parseIsoStringToMs.
const ISO8601_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const ISO8601_FULL_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/

// The text of a decimal number: an optional sign, digits with an optional
// fraction, and an optional exponent. The same rule in the three languages.
const NUMBER_LITERAL_RE = /^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?$/

// The literals whose value is text: a string, and a date without quotes.
const TEXT_KINDS = new Set([LiteralKind.STRING, LiteralKind.DATE])

const NUMBER_COMPARISON_OPERATORS = new Set([
    Operator.EQUALS,
    Operator.NOT_EQUALS,
    Operator.GREATER_THAN,
    Operator.LOWER_THAN,
    Operator.GREATER_OR_EQUALS_THAN,
    Operator.LOWER_OR_EQUALS_THAN,
])

/**
 * Shape AND calendar-validity check. Inputs that match the shape regex
 * but represent impossible calendar values (e.g. `'2026-13-45'`) are
 * rejected — the matcher will reject them at coerce time, so the
 * validator warns now.
 */
function isValidISO8601(s) {
    if (!s) return false
    if (ISO8601_DATE_RE.test(s)) {
        const y = parseInt(s.slice(0, 4), 10)
        const m = parseInt(s.slice(5, 7), 10)
        const d = parseInt(s.slice(8, 10), 10)
        return _isCalendarValid(y, m, d)
    }
    if (ISO8601_FULL_RE.test(s)) {
        const y = parseInt(s.slice(0, 4), 10)
        const m = parseInt(s.slice(5, 7), 10)
        const d = parseInt(s.slice(8, 10), 10)
        const hh = parseInt(s.slice(11, 13), 10)
        const mm = parseInt(s.slice(14, 16), 10)
        const ss = parseInt(s.slice(17, 19), 10)
        return _isCalendarValid(y, m, d) && hh < 24 && mm < 60 && ss < 60
    }
    return false
}

function _isCalendarValid(y, m, d) {
    if (m < 1 || m > 12 || d < 1 || d > 31) return false
    const probe = new Date(Date.UTC(y, m - 1, d))
    return probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d
}

export class Diagnostic {
    constructor(range, message, severity, code, error = null) {
        this.range = range
        this.message = message
        this.severity = severity
        this.code = code
        this.error = error
    }
}

// Helper: looks up the registry entry and returns a Diagnostic. On miss
// (code not in registry), returns Diagnostic with error=null — no throw.
// Drift between code constants and registry is caught at build time by
// the parity test, not at runtime. Arg order matches Diagnostic constructor.
export function makeDiag(range, message, severity, code) {
    const entry = VALIDATOR_REGISTRY[code] ?? null
    return new Diagnostic(range, message, severity, code, entry)
}

/**
 * Return the diagnostics of a parsed query for a column schema.
 *
 * Options:
 *
 * - `strictDatetimeLiterals`: give the diagnostic `invalid_datetime_literal`
 *   the severity `error`. The default severity is `warning`.
 * - `regexEngine`: the engine that compiles the pattern of `~` and `!~` for
 *   the diagnostic `invalid_regex`. It accepts the same values as the
 *   `regexEngine` option of the matcher, for example the `RE2JS` class of the
 *   `re2js` package. Without it, the pattern is not checked.
 * - `parameters`: the names of the known parameters, without `$`. When it is
 *   set, a parameter with a different name gives the warning
 *   `unknown_parameter`.
 * - `interpolate`: the check of `parameters` includes the references in quoted
 *   strings.
 *
 * @param {object | null} ast
 * @param {import('./column.js').ColumnSchema} schema
 * @param {import('../transformers/registry.js').TransformerRegistry | null} [registry]
 * @param {{ strictDatetimeLiterals?: boolean, regexEngine?: unknown, parameters?: string[], interpolate?: boolean }} [options]
 * @returns {Diagnostic[]}
 */
export function diagnose(ast, schema, registry = null, options = {}) {
    if (ast == null) return []
    if (registry == null) registry = defaultRegistry()

    const settings = {
        datetimeSeverity: options?.strictDatetimeLiterals ? 'error' : 'warning',
        regexFactory: resolveRegexEngine(options?.regexEngine),
    }
    const diags = _walk(ast, schema, registry, settings)
    if (options?.parameters) diags.push(..._diagnoseParameters(ast, options))
    return diags
}

function _diagnoseParameters(node, options) {
    if (node == null) return []
    const expr = node.expression
    if (expr == null) {
        return [..._diagnoseParameters(node.left, options), ..._diagnoseParameters(node.right, options)]
    }
    return parameters(node, options)
        .filter((ref) => !options.parameters.includes(ref.name))
        .map((ref) => {
            const fallback = (ref.location === 'function' && expr.valueRange) || expr.range
            return unknownParameterDiag(ref.name, ref.range || fallback)
        })
}

export function unknownParameterDiag(name, range) {
    return makeDiag(range || new Range(0, 0), `unknown parameter: $${name}`, 'warning', CODE_UNKNOWN_PARAMETER)
}

function _walk(node, schema, registry, settings) {
    if (node.expression != null) {
        if (isBoundList(node.expression)) return diagnoseBoundList(node.expression, schema, registry, settings)
        return _diagnoseExpression(node.expression, schema, registry, settings)
    }
    const diags = []
    if (node.left != null) {
        diags.push(..._walk(node.left, schema, registry, settings))
    }
    if (node.right != null) {
        diags.push(..._walk(node.right, schema, registry, settings))
    }
    return diags
}

// Report if a parameter was the whole list: its elements have no ranges.
function isBoundList(expression) {
    return expression.values?.length > 0 && !expression.valueRanges?.length && expression.valueRange != null
}

// Check each element of a list that came from a parameter. The range is the
// parameter, so there is one diagnostic for each code.
function diagnoseBoundList(expression, schema, registry, settings) {
    const source = expression.valueRange
    const condition = Object.create(expression)
    // A different range for each element, because a second problem in one range
    // has no diagnostic. These ranges are after the end of the condition.
    condition.valueRanges = expression.values.map((_, i) => new Range(source.end + 1 + i, source.end + 1 + i))
    const seen = new Set()
    const diags = []
    for (const diag of _diagnoseExpression(condition, schema, registry, settings)) {
        if (diag.range.start > source.end) {
            if (seen.has(diag.code)) continue
            seen.add(diag.code)
            diag.range = source
        }
        diags.push(diag)
    }
    return diags
}

// Compile a `~` pattern as the matcher does: a group of inline flags at the
// start goes to the engine as flags. Returns the text of the error, or null.
function regexCompileError(regexFactory, pattern) {
    try {
        const flagMatch = pattern.match(/^\(\?([imsu]+)\)/)
        const flags = flagMatch ? flagMatch[1] : ''
        const cleanPattern = flagMatch ? pattern.slice(flagMatch[0].length) : pattern
        regexFactory(cleanPattern, flags)
    } catch (err) {
        return err && err.message ? err.message : String(err)
    }
    return null
}

export function jsToFlyQLType(v) {
    if (typeof v === 'boolean') return Type.Bool
    if (typeof v === 'number' && Number.isInteger(v)) return Type.Int
    if (typeof v === 'number') return Type.Float
    if (typeof v === 'string') return Type.String
    return null
}

// Walks a dotted path against the schema. Returns { resolved, parentPermissive }.
// On full resolution, parentPermissive is false (unused). On failure mid-walk,
// parentPermissive reports whether the deepest resolved parent is a JSON-family
// type (per typePermitsUnknownChildren) — callers use this to suppress the
// unknown-column diagnostic for paths under semantically dynamic parents.
// Exported (with underscore-prefixed name) so columns/validator.js can reuse
// the same predicate for transformer-arg and renderer-arg COL-kind references.
export function _walkAndCheckPermissive(schema, segments) {
    if (!segments || segments.length === 0) return { resolved: false, parentPermissive: false }
    let col = schema.get(segments[0])
    if (col == null) return { resolved: false, parentPermissive: false }
    for (let i = 1; i < segments.length; i++) {
        if (col.children == null) {
            return { resolved: false, parentPermissive: typePermitsUnknownChildren(col.type) }
        }
        const child = ownValue(col.children, segments[i]) || null
        if (child == null) {
            return { resolved: false, parentPermissive: typePermitsUnknownChildren(col.type) }
        }
        col = child
    }
    return { resolved: true, parentPermissive: false }
}

function _diagnoseExpression(expression, schema, registry, settings) {
    // bindParams replaced the condition: the database does not read the key.
    if (expression.valueType === LiteralKind.CONSTANT) return []
    const diags = []
    const datetimeSeverity = settings?.datetimeSeverity ?? 'warning'
    const regexFactory = settings?.regexFactory ?? null

    if (!expression.key.segments || !expression.key.segmentRanges || expression.key.segmentRanges.length < 1) {
        diags.push(
            makeDiag(
                new Range(0, 0),
                'AST missing source ranges \u2014 diagnose() requires a parser-produced AST',
                'error',
                CODE_INVALID_AST,
            ),
        )
        return diags
    }

    let col = schema.get(expression.key.segments[0])
    let prevOutputType
    // The Map column when the key is a path to a value of a map.
    let mapCol = null

    if (col == null) {
        diags.push(
            makeDiag(
                expression.key.segmentRanges[0],
                `column '${expression.key.segments[0]}' is not defined`,
                'error',
                CODE_UNKNOWN_COLUMN,
            ),
        )
        prevOutputType = null
    } else {
        for (let i = 1; i < expression.key.segments.length; i++) {
            const seg = expression.key.segments[i]
            if (seg === '') break
            if (col.children == null) {
                if (typePermitsUnknownChildren(col.type)) {
                    if (col.type === Type.Map) mapCol = col
                    col = null
                    break
                }
                diags.push(
                    makeDiag(
                        expression.key.segmentRanges[i],
                        `column '${seg}' is not defined`,
                        'error',
                        CODE_UNKNOWN_COLUMN,
                    ),
                )
                col = null
                break
            }
            const child = ownValue(col.children, seg) || null
            if (child == null) {
                if (typePermitsUnknownChildren(col.type)) {
                    col = null
                    break
                }
                diags.push(
                    makeDiag(
                        expression.key.segmentRanges[i],
                        `column '${seg}' is not defined`,
                        'error',
                        CODE_UNKNOWN_COLUMN,
                    ),
                )
                col = null
                break
            }
            col = child
        }
        prevOutputType = col != null && col.type && col.type !== Type.Unknown ? col.type : null
    }

    for (const transformer of expression.key.transformers) {
        const t = registry.get(transformer.name)

        if (t == null) {
            diags.push(
                makeDiag(
                    transformer.nameRange,
                    `unknown transformer: '${transformer.name}'`,
                    'error',
                    CODE_UNKNOWN_TRANSFORMER,
                ),
            )
            prevOutputType = null
            continue
        }

        const requiredCount = t.argSchema.filter((s) => s.required).length
        const maxCount = t.argSchema.length
        const got = transformer.arguments.length
        if (got < requiredCount || got > maxCount) {
            let expectStr
            if (requiredCount === maxCount) {
                expectStr = `${requiredCount} arguments`
            } else {
                expectStr = `${requiredCount}..${maxCount} arguments`
            }
            diags.push(
                makeDiag(
                    transformer.range,
                    `${transformer.name} expects ${expectStr}, got ${got}`,
                    'error',
                    CODE_ARG_COUNT,
                ),
            )
        }

        for (let j = 0; j < transformer.arguments.length; j++) {
            if (j >= t.argSchema.length) break
            const expected = t.argSchema[j].type
            const actual = jsToFlyQLType(transformer.arguments[j])
            if (actual == null) continue
            if (actual === expected) continue
            if (actual === Type.Int && expected === Type.Float) continue
            diags.push(
                makeDiag(
                    transformer.argumentRanges[j],
                    `argument ${j + 1} of ${transformer.name}: expected ${expected}, got ${actual}`,
                    'error',
                    CODE_ARG_TYPE,
                ),
            )
        }

        if (prevOutputType != null && t.inputType !== Type.Any && prevOutputType !== t.inputType) {
            diags.push(
                makeDiag(
                    transformer.nameRange,
                    `${transformer.name} expects ${t.inputType} input, got ${prevOutputType}`,
                    'error',
                    CODE_CHAIN_TYPE,
                ),
            )
        }

        prevOutputType = t.outputType
    }

    const emittedRanges = new Set()
    const rangeKey = (r) => `${r.start}:${r.end}`

    if (
        expression.valueType === LiteralKind.COLUMN &&
        typeof expression.value === 'string' &&
        expression.value !== ''
    ) {
        if (!VALID_COLUMN_NAME_RE.test(expression.value)) {
            if (expression.valueRange != null) {
                diags.push(
                    makeDiag(
                        expression.valueRange,
                        `invalid character in column name '${expression.value}'`,
                        'error',
                        CODE_INVALID_COLUMN_VALUE,
                    ),
                )
                emittedRanges.add(rangeKey(expression.valueRange))
            }
        } else {
            const { resolved, parentPermissive } = _walkAndCheckPermissive(schema, expression.value.split('.'))
            if (!resolved && !parentPermissive && expression.valueRange != null) {
                diags.push(
                    makeDiag(
                        expression.valueRange,
                        `column '${expression.value}' is not defined`,
                        'error',
                        CODE_UNKNOWN_COLUMN_VALUE,
                    ),
                )
                emittedRanges.add(rangeKey(expression.valueRange))
            }
        }
    }

    if (expression.valuesTypes != null) {
        for (let i = 0; i < expression.valuesTypes.length; i++) {
            if (expression.valuesTypes[i] === LiteralKind.COLUMN && typeof expression.values[i] === 'string') {
                const val = expression.values[i]
                if (!VALID_COLUMN_NAME_RE.test(val)) {
                    if (expression.valueRanges != null && i < expression.valueRanges.length) {
                        diags.push(
                            makeDiag(
                                expression.valueRanges[i],
                                `invalid character in column name '${val}'`,
                                'error',
                                CODE_INVALID_COLUMN_VALUE,
                            ),
                        )
                        emittedRanges.add(rangeKey(expression.valueRanges[i]))
                    }
                } else {
                    const { resolved, parentPermissive } = _walkAndCheckPermissive(schema, val.split('.'))
                    if (
                        !resolved &&
                        !parentPermissive &&
                        expression.valueRanges != null &&
                        i < expression.valueRanges.length
                    ) {
                        diags.push(
                            makeDiag(
                                expression.valueRanges[i],
                                `column '${val}' is not defined`,
                                'error',
                                CODE_UNKNOWN_COLUMN_VALUE,
                            ),
                        )
                        emittedRanges.add(rangeKey(expression.valueRanges[i]))
                    }
                }
            }
        }
    }

    // Decision 16: invalid_datetime_literal for Date/DateTime columns,
    // suppressed when another diagnostic already fired for the range.
    if (col != null && (col.type === Type.Date || col.type === Type.DateTime)) {
        if (
            expression.valueType === LiteralKind.STRING &&
            typeof expression.value === 'string' &&
            expression.valueRange != null
        ) {
            const key = rangeKey(expression.valueRange)
            if (!emittedRanges.has(key) && !isValidISO8601(expression.value)) {
                diags.push(
                    makeDiag(
                        expression.valueRange,
                        `invalid iso8601 datetime literal '${expression.value}' for ${col.type} column '${col.name}'`,
                        datetimeSeverity,
                        CODE_INVALID_DATETIME_LITERAL,
                    ),
                )
                emittedRanges.add(key)
            }
        }
        if (expression.valuesTypes != null && expression.valueRanges != null) {
            for (let i = 0; i < expression.valuesTypes.length; i++) {
                if (expression.valuesTypes[i] !== LiteralKind.STRING) continue
                if (i >= expression.values.length || i >= expression.valueRanges.length) continue
                const v = expression.values[i]
                if (typeof v !== 'string') continue
                const r = expression.valueRanges[i]
                const key = rangeKey(r)
                if (emittedRanges.has(key)) continue
                if (!isValidISO8601(v)) {
                    diags.push(
                        makeDiag(
                            r,
                            `invalid iso8601 datetime literal '${v}' for ${col.type} column '${col.name}'`,
                            datetimeSeverity,
                            CODE_INVALID_DATETIME_LITERAL,
                        ),
                    )
                    emittedRanges.add(key)
                }
            }
        }
    }

    // invalid_number_literal: a string literal that is not a number, compared
    // with a number. The database cannot convert such a value. The number is
    // an Int or Float column, the output of the transformer chain of the key,
    // or a value of a map whose values are numbers.
    // Precedence: suppress when another diagnostic already fired for the range.
    const isNumberType = (type) => type === Type.Int || type === Type.Float
    const hasTransformers = expression.key.transformers != null && expression.key.transformers.length > 0
    let numberSubject = ''
    if (hasTransformers) {
        if (isNumberType(prevOutputType)) {
            const last = expression.key.transformers[expression.key.transformers.length - 1]
            numberSubject = `${prevOutputType} result of transformer '${last.name}'`
        }
    } else if (col != null && isNumberType(col.type)) {
        numberSubject = `${col.type} column '${col.name}'`
    } else if (mapCol != null && isNumberType(mapCol.valueType)) {
        numberSubject = `${mapCol.valueType} values of map column '${mapCol.name}'`
    }
    if (numberSubject !== '') {
        const check = (value, range) => {
            if (typeof value !== 'string' || range == null) return
            const key = rangeKey(range)
            if (emittedRanges.has(key) || NUMBER_LITERAL_RE.test(value)) return
            diags.push(
                makeDiag(
                    range,
                    `invalid number literal '${value}' for ${numberSubject}`,
                    'error',
                    CODE_INVALID_NUMBER_LITERAL,
                ),
            )
            emittedRanges.add(key)
        }
        if (NUMBER_COMPARISON_OPERATORS.has(expression.operator)) {
            if (TEXT_KINDS.has(expression.valueType)) check(expression.value, expression.valueRange)
        } else if (
            (expression.operator === Operator.IN || expression.operator === Operator.NOT_IN) &&
            expression.values != null &&
            expression.valuesTypes != null &&
            expression.valueRanges != null
        ) {
            for (let i = 0; i < expression.valuesTypes.length; i++) {
                if (!TEXT_KINDS.has(expression.valuesTypes[i])) continue
                if (i >= expression.values.length || i >= expression.valueRanges.length) continue
                check(expression.values[i], expression.valueRanges[i])
            }
        }
    }

    // number_for_text_value: a number compared with a value of a map whose
    // values are text. The database compares text with text, so the result is
    // an error or a comparison in text order. The host gives the type of the
    // values on the column. A key with a transformer is not checked.
    if (mapCol != null && mapCol.valueType === Type.String && !hasTransformers) {
        const keyText = expression.key.segments.join('.')
        const check = (kind, range) => {
            if (kind !== LiteralKind.INTEGER && kind !== LiteralKind.BIGINT && kind !== LiteralKind.FLOAT) return
            if (range == null) return
            const key = rangeKey(range)
            if (emittedRanges.has(key)) return
            const cast = kind === LiteralKind.FLOAT ? 'float' : 'int'
            diags.push(
                makeDiag(
                    range,
                    `the values of '${mapCol.name}' are text; write ${keyText}|${cast} to compare as a number`,
                    'error',
                    CODE_NUMBER_FOR_TEXT_VALUE,
                ),
            )
            emittedRanges.add(key)
        }
        if (NUMBER_COMPARISON_OPERATORS.has(expression.operator)) {
            check(expression.valueType, expression.valueRange)
        } else if (
            (expression.operator === Operator.IN || expression.operator === Operator.NOT_IN) &&
            expression.valuesTypes != null &&
            expression.valueRanges != null
        ) {
            for (let i = 0; i < expression.valuesTypes.length; i++) {
                if (i < expression.valueRanges.length) check(expression.valuesTypes[i], expression.valueRanges[i])
            }
        }
    }

    // invalid_regex: the string literal of ~ or !~ does not compile as a
    // regular expression. The matcher and the database cannot compile it.
    // There is no check without an engine from the host: the built-in RegExp
    // accepts a different syntax than RE2.
    if (
        regexFactory !== null &&
        (expression.operator === Operator.REGEX || expression.operator === Operator.NOT_REGEX) &&
        expression.valueType === LiteralKind.STRING &&
        typeof expression.value === 'string' &&
        expression.valueRange != null
    ) {
        const key = rangeKey(expression.valueRange)
        if (!emittedRanges.has(key)) {
            const error = regexCompileError(regexFactory, expression.value)
            if (error !== null) {
                diags.push(
                    makeDiag(
                        expression.valueRange,
                        `invalid regular expression '${expression.value}': ${error}`,
                        'error',
                        CODE_INVALID_REGEX,
                    ),
                )
                emittedRanges.add(key)
            }
        }
    }

    // Values allowlist: applies to =/!= equality values and in/not-in list
    // elements, mirroring the generators. A nested column has its own list; a
    // path inside a column has none. Null literals, patterns (like/regex) and column references are not domain
    // values and are never checked. Precedence: suppress when another
    // diagnostic already fired for the range.
    // A path that is not complete, `user.`, has an empty segment.
    if (col != null && col.values && col.values.length > 0 && !expression.key.segments.includes('')) {
        if (
            (expression.operator === Operator.EQUALS || expression.operator === Operator.NOT_EQUALS) &&
            expression.valueType !== LiteralKind.NULL &&
            expression.valueType !== LiteralKind.COLUMN &&
            expression.valueType !== LiteralKind.FUNCTION &&
            expression.valueType !== LiteralKind.PARAMETER &&
            expression.valueRange != null
        ) {
            const valueStr = String(expression.value)
            const key = rangeKey(expression.valueRange)
            if (!emittedRanges.has(key) && !col.values.includes(valueStr)) {
                diags.push(
                    makeDiag(expression.valueRange, `unknown value: ${valueStr}`, 'error', CODE_VALUE_NOT_ALLOWED),
                )
                emittedRanges.add(key)
            }
        }
        if (
            (expression.operator === Operator.IN || expression.operator === Operator.NOT_IN) &&
            expression.values != null &&
            expression.valueRanges != null
        ) {
            for (let i = 0; i < expression.values.length; i++) {
                if (
                    expression.valuesTypes != null &&
                    i < expression.valuesTypes.length &&
                    (expression.valuesTypes[i] === LiteralKind.NULL ||
                        expression.valuesTypes[i] === LiteralKind.COLUMN ||
                        expression.valuesTypes[i] === LiteralKind.PARAMETER)
                ) {
                    continue
                }
                if (i >= expression.valueRanges.length) continue
                const valueStr = String(expression.values[i])
                if (col.values.includes(valueStr)) continue
                const r = expression.valueRanges[i]
                const key = rangeKey(r)
                if (emittedRanges.has(key)) continue
                diags.push(makeDiag(r, `unknown value: ${valueStr}`, 'error', CODE_VALUE_NOT_ALLOWED))
                emittedRanges.add(key)
            }
        }
    }

    return diags
}
