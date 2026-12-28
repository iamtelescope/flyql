import { Type } from '../flyql_type.js'

const SQL_ESCAPE_CHARS_MAP = {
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

// Characters that go into the literal as is for a dialect. PostgreSQL has no
// \a or \v escape, and an escape that StarRocks does not know would lose its
// backslash, so the value would change.
const SQL_RAW_CHARS = {
    postgresql: '\x07\v',
    starrocks: '\x07\v\f',
}

/**
 * Encode `value` as a SQL string literal for `dialect`.
 *
 * Transformer arguments come from the query text, thus they are untrusted
 * input. Each `Transformer.sql()` implementation must use this function (or
 * an equivalent dialect-aware encoder) before it puts an argument into the
 * SQL text.
 *
 * ClickHouse and StarRocks read backslash escapes in a plain '...' literal.
 * PostgreSQL reads them only in an escape-string literal (E'...'), so that
 * prefix is added when the value needs an escape.
 */
export function sqlStringLiteral(dialect, value) {
    const text = String(value)
    let escaped = ''
    let needsEscape = false
    const rawChars = SQL_RAW_CHARS[dialect] ?? ''
    for (const ch of text) {
        const replacement = rawChars.includes(ch) ? undefined : SQL_ESCAPE_CHARS_MAP[ch]
        if (replacement !== undefined) {
            escaped += replacement
            needsEscape = true
        } else {
            escaped += ch
        }
    }
    if (dialect === 'postgresql' && needsEscape) {
        return `E'${escaped}'`
    }
    return `'${escaped}'`
}

export class ArgSpec {
    constructor(type, required = true) {
        this.type = type
        this.required = required
    }
}

export class Transformer {
    get name() {
        throw new Error('not implemented')
    }

    get inputType() {
        throw new Error('not implemented')
    }

    get outputType() {
        throw new Error('not implemented')
    }

    get argSchema() {
        return []
    }

    /**
     * The name of the transformer that this one is a second name for, or
     * null. The editor does not suggest a second name, unless the typed
     * text fits only the second name.
     */
    get aliasOf() {
        return null
    }

    get description() {
        return ''
    }

    sql(dialect, columnRef, _args = []) {
        throw new Error('not implemented')
    }

    apply(value, _args = []) {
        throw new Error('not implemented')
    }
}

// Re-export Type so existing `import { Type } from '../transformers/base.js'`
// patterns continue to work, but new code should import from
// '../flyql_type.js' directly.
export { Type }
