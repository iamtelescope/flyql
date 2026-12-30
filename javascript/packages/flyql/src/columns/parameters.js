/** Parameters in the arguments of transformers and renderers of a column list. */

import { ParameterBinder, ParameterCollector } from '../bind.js'
import { Parameter } from '../core/parameter.js'
import { COLUMNS_ERR_INVALID_PARAMETER_NAME, COLUMNS_ERR_UNCLOSED_PARAMETER_BRACE } from '../errors_generated.js'

/**
 * Read `$name`, `${name}` or `$1`. The result has `param`, or the `message`
 * and the `errno` of the error.
 */
export function parseParameter(text) {
    const invalid = (message) => ({ message, errno: COLUMNS_ERR_INVALID_PARAMETER_NAME })
    let name = text.slice(1)
    if (name.startsWith('{')) {
        if (!name.includes('}')) {
            return { message: 'unclosed parameter brace', errno: COLUMNS_ERR_UNCLOSED_PARAMETER_BRACE }
        }
        if (!name.endsWith('}')) return invalid('invalid parameter name')
        name = name.slice(1, -1)
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return { param: new Parameter(name, false) }
    if (/^[0-9]+$/.test(name)) {
        return /[1-9]/.test(name)
            ? { param: new Parameter(name, true) }
            : invalid('positional parameters are 1-indexed')
    }
    return invalid(name ? 'invalid parameter name' : 'empty parameter name')
}

/**
 * Return the parameters of a parsed column list, from left to right. The
 * location is 'transformer_argument' or 'renderer_argument'.
 *
 * @param {ParsedColumn[]} columns
 * @param {Object} [options]
 * @param {boolean} [options.interpolate=false] - Add the references in the
 *     quoted strings, with the location 'template'.
 * @returns {ParameterRef[]}
 */
export function parameters(columns, options) {
    const collector = new ParameterCollector(options)
    for (const column of columns) {
        ;(column.transformers || []).forEach((step, i) => {
            const ranges = column.transformerRanges?.[i]?.argumentRanges
            collector.addArguments(step.arguments, ranges, step.quotedArguments, 'transformer_argument')
        })
        ;(column.renderers || []).forEach((step, i) => {
            const ranges = column.rendererRanges?.[i]?.argumentRanges
            collector.addArguments(step.arguments, ranges, step.quotedArguments, 'renderer_argument')
        })
    }
    return collector.refs
}

/**
 * Put values in the place of the parameters of a parsed column list. It
 * changes the columns in place and returns them. The options are the options
 * of `bindParams` of the package `flyql`. A value must be a string or a
 * number. The text of a template gets no escaping.
 *
 * @param {ParsedColumn[]} columns
 * @param {Object} params
 * @param {Object} [options]
 * @returns {ParsedColumn[]}
 * @throws {FlyqlError} for the same causes as `bindParams` of `flyql`.
 */
export function bindParams(columns, params, { allowUnused = false, interpolate = false, modifiers = null } = {}) {
    const binder = new ParameterBinder(params, { interpolate, modifiers })
    const bind = (kind, step) => {
        binder.bindArguments(kind, step.arguments, step.quotedArguments)
        // The kinds were for the arguments before the binding.
        if (step.argumentKinds) {
            step.argumentKinds = step.argumentKinds.map((k) => (k === 'param' ? 'bound' : k))
        }
    }
    for (const column of columns) {
        for (const step of column.transformers || []) bind('transformer', step)
        for (const step of column.renderers || []) bind('renderer', step)
    }
    binder.finish(allowUnused)
    return columns
}
