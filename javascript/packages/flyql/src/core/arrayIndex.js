// An array index in a key is 1 to 9 ASCII digits: no sign, no space, no
// exponent, no hexadecimal form. Python and Go use the same rule. The matcher
// and the SQL generators share it.
const ARRAY_INDEX_PATTERN = /^[0-9]{1,9}$/

/**
 * Returns the index as a number, or NaN if the text is not a valid index.
 */
export function parseArrayIndex(text) {
    if (typeof text !== 'string' || !ARRAY_INDEX_PATTERN.test(text)) {
        return NaN
    }
    return Number(text)
}

/**
 * parseArrayIndex without leading zeros: "7" is an index, "007" is not.
 * A JSON path uses it, because there "007" is a key.
 */
export function parseCanonicalIndex(text) {
    const index = parseArrayIndex(text)
    if (isNaN(index) || (text.length > 1 && text[0] === '0')) {
        return NaN
    }
    return index
}
