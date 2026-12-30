/**
 * flyql.literal.LiteralKind — parser AST literal-kind vocabulary.
 *
 * Records what kind of literal a parsed value represents (number, null,
 * column reference, function call, parameter, etc.). Unrelated to
 * flyql.Type which is the column/value semantic-type vocabulary; the two
 * were merged in name historically (both formerly called ValueType-ish)
 * but represent different concepts. See unify-column-type-system spec,
 * Tech Decision #2.
 */
export const LiteralKind = Object.freeze({
    INTEGER: 'int',
    BIGINT: 'bigint',
    FLOAT: 'float',
    STRING: 'string',
    BOOLEAN: 'bool',
    NULL: 'null',
    ARRAY: 'array',
    COLUMN: 'column',
    // An ISO-8601 date or datetime without quotes. The value is its text.
    DATE: 'date',
    FUNCTION: 'function',
    PARAMETER: 'parameter',
    // A query in which bindParams removed all conditions (see Unset). Its value
    // is true.
    CONSTANT: 'constant',
})
