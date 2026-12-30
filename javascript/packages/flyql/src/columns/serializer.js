import { ParsedColumn } from './column.js'
import { parseParameter } from './parameters.js'
import { Parameter } from '../core/parameter.js'
import { formatKey, parseKey } from '../core/key.js'
import { UNICODE_LETTER_OR_DIGIT } from '../core/char.js'

// The characters that the parser reads from a backslash pair. A newline with
// no escape is not part of the text for the parser.
const ESCAPES = {
    '\\': '\\\\',
    '\b': '\\b',
    '\f': '\\f',
    '\n': '\\n',
    '\r': '\\r',
    '\t': '\\t',
    '\v': '\\v',
}

// The characters of a name or an alias that are not letters or digits.
const NAME_PUNCTUATION = '_-.:/\'"\\@'

function quoteForMessage(value) {
    return JSON.stringify(value)
}

function escapeText(value, quote = '') {
    let out = ''
    for (const char of value) {
        if (Object.prototype.hasOwnProperty.call(ESCAPES, char)) {
            out += ESCAPES[char]
        } else if (quote && char === quote) {
            out += '\\' + char
        } else {
            out += char
        }
    }
    return out
}

// True if the parser reads value, with no quotes, as the same string.
function isBareArgument(value) {
    if (!value || /[,()]/.test(value)) {
        return false
    }
    if (' \'"$'.includes(value[0])) {
        return false
    }
    return Number.isNaN(Number(value))
}

function serializeStringArgument(value) {
    // A string that ends with a backslash cannot be in quotes: the parser
    // reads the closing quote after a backslash as text.
    if (value.endsWith('\\')) {
        if (isBareArgument(value)) {
            return escapeText(value)
        }
        throw new Error(`string ${quoteForMessage(value)} ends with a backslash and cannot be written as an argument`)
    }
    const quote = value.includes("'") ? '"' : "'"
    return quote + escapeText(value, quote) + quote
}

// A Parameter, or its form in ParsedColumn.asDict().
function isParameter(value) {
    if (value instanceof Parameter) return true
    if (value === null || typeof value !== 'object') return false
    return Object.keys(value).sort().join() === 'name,positional'
}

function serializeParameter({ name, positional }) {
    const text = `$${name}`
    const { param } = parseParameter(text)
    if (!param || param.name !== name || param.positional !== positional) {
        throw new Error(`parameter name ${quoteForMessage(name)} is not correct`)
    }
    return text
}

function serializeArgument(value) {
    if (isParameter(value)) {
        return serializeParameter(value)
    }
    if (typeof value === 'string') {
        return serializeStringArgument(value)
    }
    if (typeof value === 'bigint') {
        return value.toString()
    }
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            throw new Error('number is not finite')
        }
        return String(value)
    }
    const type = value === null ? 'null' : typeof value
    throw new Error(`value of type ${type} is not a string or a number`)
}

function serializeStep(kind, step) {
    const name = (step && step.name) || ''
    if (!name) {
        throw new Error(`${kind} has no name`)
    }
    for (const char of name) {
        if (char !== '_' && !UNICODE_LETTER_OR_DIGIT.test(char)) {
            throw new Error(
                `${kind} name ${quoteForMessage(name)} has the character ${quoteForMessage(char)} that is not permitted`,
            )
        }
    }
    const args = (step && step.arguments) || []
    if (args.length === 0) {
        return name
    }
    const parts = args.map((argument, index) => {
        try {
            return serializeArgument(argument)
        } catch (err) {
            throw new Error(`${kind} ${name}: argument ${index + 1}: ${err.message}`)
        }
    })
    return `${name}(${parts.join(', ')})`
}

function checkAlias(alias) {
    if (alias.startsWith(' ') || alias.endsWith(' ')) {
        throw new Error(`alias ${quoteForMessage(alias)} starts or ends with a space`)
    }
    for (const char of alias) {
        if (char !== ' ' && !UNICODE_LETTER_OR_DIGIT.test(char) && !NAME_PUNCTUATION.includes(char)) {
            throw new Error(
                `alias ${quoteForMessage(alias)} has the character ${quoteForMessage(char)} that is not permitted`,
            )
        }
    }
}

function sameSegments(a, b) {
    return a.length === b.length && a.every((segment, index) => segment === b[index])
}

function serializeName(name, segments) {
    const hasSegments = Array.isArray(segments) && segments.length > 0
    if (name) {
        if (!hasSegments) {
            return name
        }
        try {
            if (sameSegments(parseKey(name).segments, segments)) {
                return name
            }
        } catch {
            // The name does not parse: build it from the segments.
        }
    }
    if (!hasSegments) {
        throw new Error('column has no name')
    }
    return formatKey(segments)
}

function serializeColumn(column) {
    let segments
    if (column instanceof ParsedColumn) {
        segments = column.key ? column.key.segments : null
    } else {
        segments = column.segments
    }
    const alias = column.alias
    const renderers = column.renderers || []

    let text = serializeName(column.name || '', segments)
    for (const transformer of column.transformers || []) {
        text += '|' + serializeStep('transformer', transformer)
    }
    if (alias) {
        checkAlias(alias)
        text += ' as ' + escapeText(alias)
    }
    for (const renderer of renderers) {
        if (!alias) {
            throw new Error('renderers require an alias')
        }
        text += '|' + serializeStep('renderer', renderer)
    }
    return text
}

/**
 * Return the text of a columns expression for the given columns.
 *
 * It is the inverse of `parse`: the result parses back to columns with the
 * same name segments, transformers, alias and renderers. A column is a
 * `ParsedColumn` or a plain object with the keys of `ParsedColumn.asDict()`
 * (`name` or `segments`, `transformers`, `alias`, `renderers`).
 *
 * The name of a column is its `name` when that name parses to its segments,
 * or when there are no segments. In all other cases the name is built from
 * the segments, and each segment gets quotes when it needs them. A string
 * argument is put in quotes. A number argument is written as a number, and a
 * `Parameter` as `$name`.
 *
 * @param {Array<ParsedColumn|object>} columns
 * @returns {string}
 * @throws {Error} for a column that no columns expression can give.
 */
export function serialize(columns) {
    return columns
        .map((column, index) => {
            try {
                return serializeColumn(column)
            } catch (err) {
                throw new Error(`column ${index}: ${err.message}`)
            }
        })
        .join(', ')
}
