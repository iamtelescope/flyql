/**
 * Parameter binding for FlyQL ASTs.
 *
 * `bindParams()` walks a parsed AST and substitutes parameter placeholders with
 * concrete values. Parameters can appear in:
 *
 *   - Expression values:        `status=$code`
 *   - IN-list values:           `status in [$x, $y]`
 *   - Function arguments:       `created=ago($duration)`
 *   - Whole IN lists:           `status in $codes`
 *   - Transformer arguments:    `key|transform($arg)=value`
 *   - Quoted strings, only with `interpolate`: `message like "%${text}%"`
 *
 * bindParams() mutates the AST in place and returns the same Node.
 * parameters() lists the parameters of an AST.
 */

import { Parameter, FunctionCall, Duration, validateDuration, validateDurations } from './core/expression.js'
import { BoolOperator, Operator } from './core/constants.js'
import { FlyqlError } from './core/exceptions.js'
import { codePointLength, parseKey } from './core/key.js'
import { ColumnRef, Unset } from './core/parameter.js'
import { Range } from './core/range.js'
import { LiteralKind } from './literal/literal_kind.js'
import {
    MAX_TEMPLATE_REFERENCES,
    MAX_TEMPLATE_TEXT,
    TemplateWriter,
    defaultModifierRegistry,
    scanTemplate,
    writeReference,
} from './template.js'

// The limits of one bind. A short query can use a long list or a long text many
// times.
const MAX_LIST_ITEMS = 100_000
const MAX_VALUE_TEXT = 10_000_000

const MAX_SAFE = Number.MAX_SAFE_INTEGER
const MIN_SAFE = Number.MIN_SAFE_INTEGER
const DURATION_UNITS = ['s', 'm', 'h', 'd', 'w']

function _typeName(value) {
    if (value === null) return 'null'
    if (Array.isArray(value)) return 'array'
    return typeof value
}

function _valueTypeFor(value) {
    if (value === null) return LiteralKind.NULL
    if (typeof value === 'boolean') return LiteralKind.BOOLEAN
    if (typeof value === 'number') {
        if (Number.isInteger(value)) {
            if (value > MAX_SAFE || value < MIN_SAFE) {
                return LiteralKind.BIGINT
            }
            return LiteralKind.INTEGER
        }
        return LiteralKind.FLOAT
    }
    if (typeof value === 'string') return LiteralKind.STRING
    throw new FlyqlError(`unsupported parameter value type: ${_typeName(value)}`)
}

/** A bound value and its kind, as the parser gives them. */
function _typedValue(value) {
    if (!(value instanceof ColumnRef)) return [value, _valueTypeFor(value)]
    let key = null
    try {
        if (typeof value.name === 'string') key = parseKey(value.name)
    } catch {
        // The error is below.
    }
    if (!key || key.segments.length === 0 || key.segments.includes('') || key.transformers.length > 0) {
        throw new FlyqlError(`invalid column reference: ${value.name}`)
    }
    return [value.name, LiteralKind.COLUMN]
}

/** Mark the condition as "no filter". `_removeUnset` removes it. */
function _bindUnset(expr) {
    expr.value = true
    expr.valueType = LiteralKind.CONSTANT
    expr.values = null
    expr.valuesTypes = null
}

/** The node without the conditions that are "no filter", or null when nothing stays. */
function _withoutUnset(node) {
    if (!node) return null
    if (node.expression) return node.expression.valueType === LiteralKind.CONSTANT ? null : node
    const left = _withoutUnset(node.left)
    const right = _withoutUnset(node.right)
    if (left && right) {
        node.left = left
        node.right = right
        return node
    }
    const only = left || right
    if (only && node.negated) {
        only.negated = !only.negated
        // The caller can have a reference to this node: keep its meaning.
        node.negated = false
    }
    return only
}

function _firstLeaf(node) {
    const child = node.left || node.right
    return child ? _firstLeaf(child) : node
}

/**
 * Remove the conditions that are "no filter", as if the query did not have
 * them. When nothing stays, the query is one constant that is true.
 */
function _removeUnset(root) {
    if (root.expression) {
        if (root.expression.valueType === LiteralKind.CONSTANT) root.negated = false
        return
    }
    const leaf = _firstLeaf(root)
    const left = _withoutUnset(root.left)
    const right = _withoutUnset(root.right)
    if (left && right) {
        root.left = left
        root.right = right
        return
    }
    let only = left || right
    if (!only) {
        leaf.negated = false
        root.negated = false
        only = leaf
    }
    // The same form as the parser gives for the query without the conditions.
    if (!only.expression && !only.negated) {
        root.left = only.left
        root.right = only.right
        root.boolOperator = only.boolOperator
        root.boolOperatorRange = only.boolOperatorRange
        return
    }
    root.left = only.expression ? only : null
    root.right = only.expression ? null : only
    root.boolOperator = BoolOperator.AND
    root.boolOperatorRange = null
}

function _refuseUnsetElement(value, name) {
    if (value === Unset) throw new FlyqlError(`Unset is allowed only as the whole value: $${name}`)
}

/** Throw for a value that is correct only as the value of a condition. */
function _refuseMarker(value, name) {
    if (value === Unset) throw new FlyqlError(`Unset is not allowed here: $${name}`)
    if (value instanceof ColumnRef) throw new FlyqlError(`ColumnRef is not allowed here: $${name}`)
}

function _parseDuration(value) {
    if (!value || value.length < 2) {
        throw new FlyqlError(`invalid duration value: ${JSON.stringify(value)}`)
    }
    const unit = value[value.length - 1]
    if (!DURATION_UNITS.includes(unit)) {
        throw new FlyqlError(`invalid duration unit '${unit}' — expected one of ${DURATION_UNITS.join(',')}`)
    }
    const numStr = value.slice(0, -1)
    if (!/^-?[0-9]{1,9}$/.test(numStr)) {
        throw new FlyqlError(`invalid duration value: ${JSON.stringify(value)}`)
    }
    const num = parseInt(numStr, 10)
    return new Duration(num, unit)
}

// A host that builds arguments does not say which strings are in quotes.
function _isQuoted(quoted, index) {
    return !quoted || index >= quoted.length || quoted[index]
}

/** The values of the parameters, and which of them the query uses. */
export class ParameterBinder {
    constructor(params, { interpolate = false, modifiers = null } = {}) {
        if (params === null || typeof params !== 'object' || Array.isArray(params)) {
            throw new FlyqlError('bindParams() params must be a plain object')
        }
        this.params = params
        this.interpolate = interpolate
        this.modifiers = modifiers || defaultModifierRegistry()
        this.consumed = new Set()
        this.maxPositional = 0
        this.unset = []
        this._templateReferences = 0
        this._templateText = 0
        this._listItems = 0
        this._valueText = 0
    }

    /** Look up a value, mark it as used and keep the largest index. */
    resolve(param) {
        if (param.positional) {
            this.maxPositional = Math.max(this.maxPositional, parseInt(param.name, 10))
        }
        const value = this._lookup(param.name)
        this.chargeText(value)
        return value
    }

    /** Count the text of a value each time the query uses it. */
    chargeText(value) {
        // The text of a number is always short.
        const text = value instanceof ColumnRef ? value.name : value
        if (typeof text !== 'string') return
        this._valueText += codePointLength(text)
        if (this._valueText > MAX_VALUE_TEXT) {
            throw new FlyqlError(`parameter values are too long: the limit is ${MAX_VALUE_TEXT} characters`)
        }
    }

    /** Count the items of a list each time the query uses it. */
    chargeList(items) {
        this._listItems += items.length
        if (this._listItems > MAX_LIST_ITEMS) {
            throw new FlyqlError(`too many items in list parameters: the limit is ${MAX_LIST_ITEMS}`)
        }
    }

    _lookup(name) {
        if (!Object.prototype.hasOwnProperty.call(this.params, name)) {
            throw new FlyqlError(`unbound parameter: $${name}`)
        }
        this.consumed.add(name)
        return this.params[name]
    }

    /** Look up a value in a position that does not accept a list. */
    resolveScalar(param) {
        const value = this.resolve(param)
        if (Array.isArray(value)) {
            throw new FlyqlError(`array value for scalar parameter: $${param.name}`)
        }
        return value
    }

    /** Look up a value in a position that accepts only a plain scalar. */
    resolvePlain(param) {
        const value = this.resolveScalar(param)
        _refuseMarker(value, param.name)
        return value
    }

    /** Replace the references in a quoted string. The values are not read again. */
    expand(text, operator = null) {
        if (!this.interpolate) return text
        const writer = new TemplateWriter(operator)
        for (const part of scanTemplate(text)) {
            if (part.error) throw new FlyqlError(part.error)
            if (!part.name) {
                writer.write(part.text)
                continue
            }
            this._templateReferences++
            if (this._templateReferences > MAX_TEMPLATE_REFERENCES) {
                throw new FlyqlError(`too many template references: the limit is ${MAX_TEMPLATE_REFERENCES}`)
            }
            const value = this._lookup(part.name)
            if (Array.isArray(value)) this.chargeList(value)
            for (const item of Array.isArray(value) ? value : [value]) _refuseMarker(item, part.name)
            this._templateText += codePointLength(writeReference(writer, part, value, this.modifiers))
            if (this._templateText > MAX_TEMPLATE_TEXT) {
                throw new FlyqlError(`template values are too long: the limit is ${MAX_TEMPLATE_TEXT} characters`)
            }
        }
        return writer.text()
    }

    /** Resolve the arguments of a transformer or a renderer in place. */
    bindArguments(kind, args, quoted) {
        args.forEach((arg, i) => {
            if (arg instanceof Parameter) {
                const value = this.resolve(arg)
                _refuseMarker(value, arg.name)
                if (typeof value !== 'string' && typeof value !== 'number') {
                    throw new FlyqlError(`${kind} argument parameter must be a scalar: $${arg.name}`)
                }
                args[i] = value
            } else if (typeof arg === 'string' && _isQuoted(quoted, i)) {
                args[i] = this.expand(arg)
            }
        })
    }

    /** Check the names after the binding. */
    finish(allowUnused) {
        if (!allowUnused) {
            for (const key of Object.keys(this.params)) {
                if (!this.consumed.has(key)) throw new FlyqlError(`unused parameter: ${key}`)
            }
        }
        // Every positional index from 1 to the largest must have a value.
        for (let i = 1; i <= this.maxPositional; i++) {
            if (!Object.prototype.hasOwnProperty.call(this.params, String(i))) {
                throw new FlyqlError(`unbound parameter: $${i}`)
            }
        }
    }
}

function _bindFunctionCall(fc, binder) {
    if (!fc.parameterArgs || fc.parameterArgs.length === 0) {
        return
    }

    if (fc.name === 'ago') {
        for (const param of fc.parameterArgs) {
            const value = binder.resolvePlain(param)
            if (typeof value === 'string') {
                fc.durationArgs.push(_parseDuration(value))
            } else if (value instanceof Duration) {
                // The object can change after its construction.
                validateDuration(value)
                fc.durationArgs.push(value)
            } else {
                throw new FlyqlError(`ago() parameter must be a duration string or Duration, got ${_typeName(value)}`)
            }
        }
        // The limit also applies to the total of the durations.
        validateDurations(fc.durationArgs)
    } else if (fc.name === 'today') {
        if (fc.parameterArgs.length > 1) {
            throw new FlyqlError('today() accepts at most one parameter (timezone)')
        }
        const value = binder.resolvePlain(fc.parameterArgs[0])
        if (typeof value !== 'string') {
            throw new FlyqlError(`today() timezone parameter must be a string, got ${_typeName(value)}`)
        }
        fc.timezone = value
    } else if (fc.name === 'startOf') {
        let idx = 0
        if (!fc.unit) {
            const value = binder.resolvePlain(fc.parameterArgs[idx])
            if (typeof value !== 'string') {
                throw new FlyqlError(`startOf() unit parameter must be a string, got ${_typeName(value)}`)
            }
            if (value !== 'day' && value !== 'week' && value !== 'month') {
                throw new FlyqlError(`invalid unit '${value}' — expected 'day', 'week', or 'month'`)
            }
            fc.unit = value
            idx += 1
        }
        if (idx < fc.parameterArgs.length) {
            const value = binder.resolvePlain(fc.parameterArgs[idx])
            if (typeof value !== 'string') {
                throw new FlyqlError(`startOf() timezone parameter must be a string, got ${_typeName(value)}`)
            }
            fc.timezone = value
            idx += 1
        }
        if (idx < fc.parameterArgs.length) {
            throw new FlyqlError('startOf() accepts at most two parameters (unit, timezone)')
        }
    } else if (fc.name === 'now') {
        throw new FlyqlError('now() does not accept arguments')
    } else {
        throw new FlyqlError(`unknown function: ${fc.name}`)
    }

    fc.parameterArgs = []
}

function _bindExpression(expr, binder) {
    _bindValue(expr, binder)
    for (const t of expr.key.transformers || []) {
        binder.bindArguments('transformer', t.arguments, t.quotedArguments)
    }
}

function _bindValue(expr, binder) {
    // Case 0: a parameter is the whole list. The result is the same as the
    // expression of a literal list.
    if (expr.value instanceof Parameter && (expr.operator === Operator.IN || expr.operator === Operator.NOT_IN)) {
        const items = binder.resolve(expr.value)
        if (items === Unset) {
            binder.unset.push(expr)
            return
        }
        if (!Array.isArray(items)) {
            throw new FlyqlError(`list parameter expects an array: $${expr.value.name}`)
        }
        // Before the copy of the list.
        binder.chargeList(items)
        for (const item of items) {
            _refuseUnsetElement(item, expr.value.name)
            binder.chargeText(item)
        }
        const typed = Array.from(items, _typedValue)
        expr.values = typed.map(([value]) => value)
        expr.valuesTypes = typed.length > 0 ? typed.map(([, type]) => type) : null
        expr.value = ''
        expr.valueType = null
        return
    }

    // Case 1: expression.value is a Parameter
    if (expr.value instanceof Parameter) {
        const value = binder.resolveScalar(expr.value)
        if (value === Unset) {
            binder.unset.push(expr)
            return
        }
        ;[expr.value, expr.valueType] = _typedValue(value)
        return
    }

    // Case 2: expression.value is a FunctionCall with parameterArgs
    if (expr.value instanceof FunctionCall) {
        _bindFunctionCall(expr.value, binder)
        return
    }

    // Case 3: expression.value is a quoted string
    if (expr.valueType === LiteralKind.STRING && typeof expr.value === 'string') {
        expr.value = binder.expand(expr.value, expr.operator)
        return
    }

    // Case 4: expression.values contains Parameters or strings (IN-list)
    if (expr.values !== null && expr.values !== undefined) {
        const existingTypes = expr.valuesTypes || []
        const types = []
        expr.values = expr.values.map((value, i) => {
            if (value instanceof Parameter) {
                const resolved = binder.resolveScalar(value)
                _refuseUnsetElement(resolved, value.name)
                const [bound, boundType] = _typedValue(resolved)
                types.push(boundType)
                return bound
            }
            const type = i < existingTypes.length ? existingTypes[i] : _valueTypeFor(value)
            types.push(type)
            return type === LiteralKind.STRING ? binder.expand(value) : value
        })
        expr.valuesTypes = types
    }
}

function _walk(node, binder) {
    if (node === null || node === undefined) {
        return
    }
    if (node.expression !== null && node.expression !== undefined) {
        _bindExpression(node.expression, binder)
    }
    _walk(node.left, binder)
    _walk(node.right, binder)
}

/**
 * Substitute parameter placeholders in a parsed AST with concrete values.
 *
 * @param {Node} node - The root Node of a parsed FlyQL query.
 * @param {Object} params - Mapping of parameter names (without `$` prefix) to
 *     concrete values. Positional parameters use string keys of digits
 *     (e.g. `{"1": 42}`). `new ColumnRef(name)` puts a column in the place of the
 *     parameter. `Unset` removes the condition, with a `not` before it. When no
 *     condition stays, the query is one constant that is true.
 * Mutates the tree in place. Do not reuse a bound AST with different
 * parameter sets — parse a fresh tree instead.
 * @param {Object} [options]
 * @param {boolean} [options.allowUnused=false] - Accept a parameter that the
 *     query does not use. The default is an error.
 * @param {boolean} [options.interpolate=false] - Replace `${name}` and
 *     `${name:modifier}` in quoted strings. `$$` is a dollar sign. By default a
 *     string stays as it is.
 * @param {ModifierRegistry} [options.modifiers] - The modifiers for
 *     `${name:modifier}`. The default is `defaultModifierRegistry()`.
 * @returns {Node} The same node, mutated in place.
 * @throws {FlyqlError} on missing/unused parameters, unsupported types or a
 *     template that is not correct.
 */
export function bindParams(node, params, { allowUnused = false, interpolate = false, modifiers = null } = {}) {
    const binder = new ParameterBinder(params, { interpolate, modifiers })
    _walk(node, binder)
    binder.finish(allowUnused)
    // Last, because an error must not leave a constant in the tree.
    binder.unset.forEach(_bindUnset)
    if (binder.unset.length > 0) _removeUnset(node)
    return node
}

/**
 * One use of a parameter. `location` is 'value', 'list', 'function',
 * 'transformer_argument', 'renderer_argument' or 'template'. `range` is null
 * when the position is not known: for the argument of a function, and for a
 * template in a string that has escape sequences.
 */
export class ParameterRef {
    constructor(name, positional, location, range = null) {
        this.name = name
        this.positional = positional
        this.location = location
        this.range = range
    }
}

/** Collects the uses of parameters, from left to right. */
export class ParameterCollector {
    constructor({ interpolate = false } = {}) {
        this.interpolate = interpolate
        this.refs = []
    }

    add(value, location, range) {
        if (value instanceof Parameter) {
            this.refs.push(new ParameterRef(value.name, value.positional, location, range ?? null))
        }
    }

    /** Add the references in a quoted string. `range` is the range of the string with its quotes. */
    addTemplate(text, range) {
        if (!this.interpolate || typeof text !== 'string') return
        // When the string has an escape sequence, a position in the text is
        // not a position in the source.
        const hasRange = range && range.end - range.start === codePointLength(text) + 2
        let start = hasRange ? range.start + 1 : 0
        let pos = 0
        for (const part of scanTemplate(text)) {
            if (!part.name) continue
            let partRange = null
            if (hasRange) {
                start += codePointLength(text.slice(pos, part.start))
                pos = part.start
                partRange = new Range(start, start + part.end - part.start)
            }
            this.refs.push(new ParameterRef(part.name, false, 'template', partRange))
        }
    }

    addArguments(args, ranges, quoted, location) {
        args.forEach((arg, i) => {
            this.add(arg, location, ranges?.[i])
            if (_isQuoted(quoted, i)) this.addTemplate(arg, ranges?.[i])
        })
    }

    addExpression(expr) {
        this.add(expr.value, 'value', expr.valueRange)
        if (expr.valueType === LiteralKind.STRING) this.addTemplate(expr.value, expr.valueRange)
        const values = expr.values || []
        values.forEach((value, i) => {
            this.add(value, 'list', expr.valueRanges?.[i])
            if (expr.valuesTypes?.[i] === LiteralKind.STRING) this.addTemplate(value, expr.valueRanges?.[i])
        })
        if (expr.value instanceof FunctionCall) {
            for (const arg of expr.value.parameterArgs || []) this.add(arg, 'function', null)
        }
        for (const t of expr.key.transformers || []) {
            this.addArguments(t.arguments, t.argumentRanges, t.quotedArguments, 'transformer_argument')
        }
    }

    addNode(node) {
        if (node === null || node === undefined) return
        this.addNode(node.left)
        if (node.expression) this.addExpression(node.expression)
        this.addNode(node.right)
    }
}

/**
 * Return the parameters of a parsed query, from left to right.
 *
 * In one condition, the order is: the value, the elements of the list, the
 * arguments of the function, the arguments of the transformers of the key. A
 * name that the query uses two times is in the result two times.
 *
 * @param {Node|null} node - The root Node of a parsed FlyQL query.
 * @param {Object} [options]
 * @param {boolean} [options.interpolate=false] - Add the references in the
 *     quoted strings. A part of a string that is not a correct template is not
 *     in the result; `bindParams` gives the error for it.
 * @returns {ParameterRef[]}
 */
export function parameters(node, options) {
    const collector = new ParameterCollector(options)
    collector.addNode(node)
    return collector.refs
}
