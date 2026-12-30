/** A placeholder (`$name`, `${name}` or `$1`) for a value that bindParams() puts into the tree. */
export class Parameter {
    constructor(name, positional) {
        this.name = name
        this.positional = positional
    }
}

/** A value for bindParams(): the name of a column, not a string. */
export class ColumnRef {
    constructor(name) {
        this.name = name
    }
}

/**
 * A value for bindParams(): the parameter has no value, and its condition must
 * not filter. It is not null, which is the value null.
 */
export const Unset = Symbol.for('flyql.Unset')

/** Report if the character can be in the name of a parameter. */
export function isParameterNameChar(c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_'
}
