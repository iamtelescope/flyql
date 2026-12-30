/**
 * Templates in quoted strings: `${name}`, `${name:modifier}` and `$$`.
 *
 * The parser does not know templates: for the parser, a string is a string.
 * `bindParams(node, params, { interpolate: true })` reads them in the parsed
 * tree.
 */

import { Operator } from './core/constants.js'
import { FlyqlError } from './core/exceptions.js'

const NAME = '[A-Za-z_][A-Za-z0-9_]*'
const NAME_RE = new RegExp(`^${NAME}$`)
const NAME_AT_RE = new RegExp(NAME, 'y')
const REFERENCE_RE = new RegExp(`^(${NAME})(?::(${NAME}))?$`)

const REGEX_OPERATORS = [Operator.REGEX, Operator.NOT_REGEX]
const LIKE_OPERATORS = [Operator.LIKE, Operator.NOT_LIKE, Operator.ILIKE, Operator.NOT_ILIKE]

/**
 * Split a string into its parts. A part is one of:
 *
 *   - `{ text }`
 *   - `{ name, modifier, start, end }`: a reference and its position in the
 *     string. `modifier` is null when the reference has no modifier.
 *   - `{ error }`: a part that is not a correct template.
 */
export function scanTemplate(text) {
    const parts = []
    let literal = ''
    let pos = 0
    while (pos < text.length) {
        const dollar = text.indexOf('$', pos)
        if (dollar === -1) break
        literal += text.slice(pos, dollar)
        pos = dollar + 1
        if (text[pos] === '$') {
            literal += '$'
            pos++
            continue
        }
        let part
        if (text[pos] === '{') {
            const close = text.indexOf('}', pos)
            if (close === -1) {
                part = { error: 'unclosed ${ in string template' }
                pos = text.length
            } else {
                const match = REFERENCE_RE.exec(text.slice(pos + 1, close))
                pos = close + 1
                part = match
                    ? { name: match[1], modifier: match[2] ?? null, start: dollar, end: pos }
                    : { error: `invalid template reference: ${text.slice(dollar, pos)}` }
            }
        } else {
            NAME_AT_RE.lastIndex = pos
            const match = NAME_AT_RE.exec(text)
            if (match === null) {
                literal += '$'
                continue
            }
            const name = match[0]
            pos += name.length
            part = { error: `bare $${name} in string: write \${${name}} or $$${name}` }
        }
        if (literal) parts.push({ text: literal })
        literal = ''
        parts.push(part)
    }
    literal += text.slice(pos)
    if (literal) parts.push({ text: literal })
    return parts
}

/**
 * Escape `text` so that the pattern of the operator reads it as text. In a LIKE
 * pattern a backslash escapes only `%` and `_`, and all other backslashes are
 * text, so a backslash gets no escape.
 */
export function escapeForOperator(text, operator) {
    if (REGEX_OPERATORS.includes(operator)) return text.replace(/[\\.+*?()[\]{}|^$]/g, '\\$&')
    if (LIKE_OPERATORS.includes(operator)) return text.replace(/[%_]/g, '\\$&')
    return text
}

/**
 * How `${value:name}` writes a value into a string.
 *
 * `apply` gets the value as the host gave it (it can be an array) and returns
 * a string. When `raw` is false, the result is escaped for the operator of the
 * condition. When it is true, the result goes into the string as it is: the
 * modifier must do the escaping.
 */
export class Modifier {
    constructor(name, raw, apply) {
        this.name = name
        this.raw = raw
        this.apply = apply
    }
}

// The value goes into the string with no escaping. Only a string is correct.
const RAW_MODIFIER = new Modifier('raw', true, (value) => value)

/** The modifiers that a template can use. */
export class ModifierRegistry {
    constructor() {
        this._modifiers = new Map()
    }

    get(name) {
        return this._modifiers.get(name) ?? null
    }

    register(modifier) {
        if (!NAME_RE.test(modifier.name)) {
            throw new Error(`invalid modifier name: '${modifier.name}'`)
        }
        if (this._modifiers.has(modifier.name)) {
            throw new Error(`Modifier '${modifier.name}' is already registered`)
        }
        this._modifiers.set(modifier.name, modifier)
    }

    names() {
        return [...this._modifiers.keys()]
    }
}

/** Return a new registry with the built-in modifier `raw`. */
export function defaultModifierRegistry() {
    const registry = new ModifierRegistry()
    registry.register(RAW_MODIFIER)
    return registry
}

// The limits of one bind. A short template can repeat a long value many times.
export const MAX_TEMPLATE_REFERENCES = 1000
export const MAX_TEMPLATE_TEXT = 1_000_000

// The positions in a regular expression. Only in TEXT and after "(" is an
// escaped value text: in all other positions it changes the expression.
const TEXT = 'text'
const ESCAPE = 'escape' // after a backslash
const NUMBER = 'number' // \1, \012: a digit after it is a part of it
const HEX = 'hex' // \x41
const PROPERTY = 'property' // \p, before the name
const CONTROL = 'control' // \c, before the letter
const NAME_BRACE = 'name brace' // \x{41}, \p{Greek}
const QUOTE = 'quote' // \Q...\E
const QUOTE_ESCAPE = 'quote escape'
const REPEAT = 'repeat' // {2,3}
const PAREN = 'paren' // after "("
const EMPTY_PAREN = 'empty paren' // after "(" and an empty value
const GROUP = 'group' // (?i), (?:
const GROUP_NAME = 'group name' // (?P<name>, (?<name>
// After (?x) and other options of PostgreSQL that change the syntax. The
// position stays to the end of the pattern.
const OPTIONS = 'options'
const COMMENT = 'comment' // (?#...)
const CLASS_START = 'class start' // after "["
const CLASS_FIRST = 'class first' // after "[^"
const CLASS = 'class'
const CLASS_ESCAPE = 'class escape'
const CLASS_BRACKET = 'class bracket' // after "[" in a class
const CLASS_NAME = 'class name' // [:alpha:]
const CLASS_NAME_END = 'class name end'
// After "[." or "[=" in a class. For RE2 this is text and for PostgreSQL it is
// not, so the end of the class is not known. The position stays to the end.
const CLASS_COLLATION = 'class collation'

const INSIDE_ERROR = 'a template value cannot be inside [...], {...}, (?...) or an escape sequence of the regex'

const isDigit = (c) => c >= '0' && c <= '9'
const isHexDigit = (c) => isDigit(c) || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')

function nextInClass(c) {
    if (c === ']') return TEXT
    if (c === '\\') return CLASS_ESCAPE
    return c === '[' ? CLASS_BRACKET : CLASS
}

function nextAfterEscape(c) {
    if (isDigit(c)) return NUMBER
    if (c === 'x' || c === 'u' || c === 'U') return HEX
    if (c === 'p' || c === 'P') return PROPERTY
    if (c === 'c') return CONTROL
    return c === 'Q' ? QUOTE : TEXT
}

// The position after `c`. The rules are for RE2 and for PostgreSQL together:
// where they are different, the position is not text.
function nextRegexState(state, c) {
    switch (state) {
        case ESCAPE:
            return nextAfterEscape(c)
        case PROPERTY:
            return c === '{' ? NAME_BRACE : TEXT
        case CONTROL:
            return TEXT
        case NAME_BRACE:
            return c === '}' ? TEXT : state
        case QUOTE:
            return c === '\\' ? QUOTE_ESCAPE : QUOTE
        case QUOTE_ESCAPE:
            if (c === '\\') return QUOTE_ESCAPE
            return c === 'E' ? TEXT : QUOTE
        case GROUP:
            if (c === '#') return COMMENT
            if ('beqx'.includes(c)) return OPTIONS
            if (c === 'P' || c === '<') return GROUP_NAME
            return ':=!>)'.includes(c) ? TEXT : state
        case OPTIONS:
        case CLASS_COLLATION:
            return state
        case GROUP_NAME:
            return ':=!>)'.includes(c) ? TEXT : state
        case COMMENT:
            return c === ')' ? TEXT : state
        case CLASS_ESCAPE:
            return CLASS
        case CLASS_START:
            if (c === '^') return CLASS_FIRST
            return c === ']' ? CLASS : nextInClass(c)
        case CLASS_FIRST:
            return c === ']' ? CLASS : nextInClass(c)
        case CLASS:
            return nextInClass(c)
        case CLASS_BRACKET:
            if (c === ':') return CLASS_NAME
            return c === '.' || c === '=' ? CLASS_COLLATION : nextInClass(c)
        case CLASS_NAME:
            return c === ':' ? CLASS_NAME_END : CLASS_NAME
        case CLASS_NAME_END:
            if (c === ']') return CLASS
            return c === ':' ? CLASS_NAME_END : CLASS_NAME
    }
    if (state === HEX && c === '{') return NAME_BRACE
    if (state === PAREN && c === '?') return GROUP
    if (
        (state === NUMBER && isDigit(c)) ||
        (state === HEX && isHexDigit(c)) ||
        (state === REPEAT && (isDigit(c) || c === ','))
    ) {
        return state
    }
    if (c === '\\') return ESCAPE
    if (c === '[') return CLASS_START
    if (c === '{') return REPEAT
    return c === '(' ? PAREN : TEXT
}

/**
 * Builds the text of one template. It knows the position in the pattern, so
 * that it does not read the text again for each reference.
 */
export class TemplateWriter {
    constructor(operator) {
        this._operator = operator
        this._isRegex = REGEX_OPERATORS.includes(operator)
        this._isLike = LIKE_OPERATORS.includes(operator)
        this._pieces = []
        this._last = ''
        this._regexState = TEXT
    }

    /** Add a piece of the pattern. */
    write(piece) {
        if (piece === '') return
        // A LIKE pattern has no form for the text `\` before a wildcard.
        if (this._isLike && this._last === '\\' && (piece[0] === '%' || piece[0] === '_')) {
            throw new FlyqlError('a backslash before a wildcard changes the like pattern')
        }
        // The empty value would make "(?" of "(${v}?".
        if (this._regexState === EMPTY_PAREN && piece[0] === '?') throw new FlyqlError(INSIDE_ERROR)
        if (this._isRegex) {
            for (let i = 0; i < piece.length; i++) this._regexState = nextRegexState(this._regexState, piece[i])
        }
        this._pieces.push(piece)
        this._last = piece[piece.length - 1]
    }

    /** Escape a value for the operator and add it. Return the added text. */
    writeValue(text) {
        if (this._regexState === ESCAPE) {
            // A second backslash changes the meaning of the escaped value.
            throw new FlyqlError('a backslash before a template value changes the regex')
        }
        if (this._regexState === OPTIONS) {
            throw new FlyqlError('a template value cannot be used with the regex options b, e, q and x')
        }
        if (![TEXT, PAREN, EMPTY_PAREN].includes(this._regexState)) throw new FlyqlError(INSIDE_ERROR)
        const piece = escapeForOperator(text, this._operator)
        this.write(piece)
        if (piece === '' && this._regexState === PAREN) this._regexState = EMPTY_PAREN
        return piece
    }

    text() {
        return this._pieces.join('')
    }
}

/** Add the text that replaces a reference, and return it. */
export function writeReference(writer, reference, value, registry) {
    let modifier = null
    if (reference.modifier !== null) {
        modifier = registry.get(reference.modifier)
        if (modifier === null) {
            throw new FlyqlError(`unknown template modifier: ${reference.modifier}`)
        }
    }
    let text = value
    if (modifier === null || modifier === RAW_MODIFIER) {
        if (typeof value !== 'string') {
            throw new FlyqlError(`template value must be a string: $${reference.name}`)
        }
    } else {
        text = modifier.apply(value)
        if (typeof text !== 'string') {
            throw new FlyqlError(`template modifier must return a string: ${modifier.name}`)
        }
    }
    if (modifier === null || !modifier.raw) return writer.writeValue(text)
    writer.write(text)
    return text
}
