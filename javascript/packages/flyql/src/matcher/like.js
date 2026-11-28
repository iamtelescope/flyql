import { FlyqlError } from '../core/exceptions.js'
import { ERR_LIKE_WORK_LIMIT_EXCEEDED, MATCHER_MESSAGES } from '../errors_generated.js'

/**
 * The LIKE and ILIKE matcher.
 *
 * A pattern is split at each `%` into segments. The first segment must be at
 * the start of the text and the last segment at the end. Each segment between
 * them is searched from left to right, and the first position that fits is
 * used. No other position can give a match that the first position does not
 * give, so there is no backtracking between segments.
 *
 * The work for one comparison is:
 *
 * - Linear in the text length plus the pattern length for a pattern in which
 *   each segment is only literal text or only `_` (for example `%error%`,
 *   `api-%-prod`, `____-%`).
 * - More than linear only for a segment that mixes literal text and `_` and
 *   that is between two `%` (for example `%a_b%`). The matcher finds each
 *   position of the longest literal part of the segment in one linear pass
 *   over the text, then compares the other parts of the segment at each of
 *   these positions. It counts the character comparisons of the positions
 *   that do not match and stops with an error at the limit `maxLikeSteps`.
 *
 * Each loop over characters in this file is thus one of two kinds: a pass
 * that only moves forward in the text, or work that the limit counts. Keep
 * this property when you change the file. In particular, do not search for
 * the same long literal again from each candidate position: `indexOf` for a
 * long needle that matches at overlapping positions is quadratic.
 */

/**
 * The default for the `maxLikeSteps` option: the maximum number of character
 * comparisons that one LIKE/ILIKE comparison can use in the search for a
 * segment that mixes literal text and `_`. Zero or less (or `Infinity`)
 * removes the limit.
 */
export const DEFAULT_MAX_LIKE_STEPS = 10_000_000

const ANY_ONE = -1 // `_`
const ANY_MANY = -2 // `%`

/**
 * Case folding for one UTF-16 code unit. This is the same rule that a
 * RegExp with the `i` flag (and no `u` flag) uses, so ILIKE keeps the
 * behavior that it had when LIKE was compiled to a RegExp.
 */
function foldCodeUnit(code) {
    if (code < 128) {
        return code >= 97 && code <= 122 ? code - 32 : code
    }
    const upper = String.fromCharCode(code).toUpperCase()
    if (upper.length !== 1) return code
    const upperCode = upper.charCodeAt(0)
    return upperCode < 128 ? code : upperCode
}

const ASCII_ONLY = /^[\x00-\x7f]*$/ // eslint-disable-line no-control-regex
const FOLD_CHUNK = 8192

/** Fold each code unit of `text`. The result has the same length as `text`. */
function foldText(text) {
    // For ASCII text, toUpperCase() is the same as foldCodeUnit on each unit.
    if (ASCII_ONLY.test(text)) return text.toUpperCase()
    const parts = []
    const chunk = new Array(Math.min(FOLD_CHUNK, text.length))
    for (let start = 0; start < text.length; start += FOLD_CHUNK) {
        const end = Math.min(start + FOLD_CHUNK, text.length)
        chunk.length = end - start
        for (let i = start; i < end; i++) chunk[i - start] = foldCodeUnit(text.charCodeAt(i))
        parts.push(String.fromCharCode.apply(null, chunk))
    }
    return parts.join('')
}

/** The wildcards do not match a line terminator (same as `.` in a RegExp). */
function isLineTerminator(code) {
    return code === 10 || code === 13 || code === 0x2028 || code === 0x2029
}

/**
 * A literal that is not longer than this is searched with the native
 * `indexOf`: its work is at most this many comparisons for each character of
 * the text. A longer literal is searched with `LiteralSearch`, which is
 * linear for all inputs.
 */
const NATIVE_SEARCH_MAX_LENGTH = 16

/**
 * The failure table of the Knuth-Morris-Pratt search for `needle`:
 * `table[i]` is the length of the longest proper prefix of
 * `needle.slice(0, i + 1)` that is also a suffix of it.
 */
function buildFailureTable(needle) {
    const table = new Int32Array(needle.length)
    let matched = 0
    for (let i = 1; i < needle.length; i++) {
        const code = needle.charCodeAt(i)
        while (matched > 0 && code !== needle.charCodeAt(matched)) matched = table[matched - 1]
        if (code === needle.charCodeAt(matched)) matched++
        table[i] = matched
    }
    return table
}

/**
 * Finds the positions of `needle` in `text`, from left to right, overlapping
 * positions included. All calls of `next()` together read each character of
 * the text one time, so the total work is linear in the text length.
 */
class LiteralSearch {
    constructor(needle, table, text, from) {
        this.needle = needle
        this.table = table
        this.text = text
        this.at = from
        this.matched = 0
    }

    /** The start of the next position of the needle, or -1. */
    next() {
        const { needle, table, text } = this
        const length = needle.length
        let matched = this.matched
        for (let i = this.at; i < text.length; i++) {
            const code = text.charCodeAt(i)
            while (matched > 0 && code !== needle.charCodeAt(matched)) matched = table[matched - 1]
            if (code === needle.charCodeAt(matched)) matched++
            if (matched === length) {
                this.at = i + 1
                this.matched = table[length - 1]
                return i + 1 - length
            }
        }
        this.at = text.length
        this.matched = matched
        return -1
    }
}

const LINE_TERMINATOR = /[\n\r\u2028\u2029]/g

function codesToString(codes, start, end) {
    let out = ''
    for (let i = start; i < end; i += FOLD_CHUNK) {
        out += String.fromCharCode.apply(null, codes.slice(i, Math.min(i + FOLD_CHUNK, end)))
    }
    return out
}

/**
 * Make a segment from pattern tokens that have no `%`.
 *
 * - `literal`: the text of the segment if it has no `_`, else `null`.
 * - `anchor` / `anchorOffset`: the longest run of literal text in a segment
 *   that has `_`, and its offset in the segment. `anchor` is `''` if the
 *   segment has only `_`.
 * - `searchText` / `searchTable`: the text to search for (the literal or the
 *   anchor) and its failure table. The table is `null` for a short text,
 *   which is searched with `indexOf`.
 */
function makeSegment(tokens) {
    const length = tokens.length
    let bestStart = 0
    let bestLength = 0
    let runStart = -1
    let wildcards = 0
    for (let i = 0; i <= length; i++) {
        const literal = i < length && tokens[i] !== ANY_ONE
        if (literal) {
            if (runStart === -1) runStart = i
        } else {
            if (i < length) wildcards++
            if (runStart !== -1 && i - runStart > bestLength) {
                bestStart = runStart
                bestLength = i - runStart
            }
            runStart = -1
        }
    }
    const literal = wildcards === 0 ? codesToString(tokens, 0, length) : null
    const anchor = wildcards === 0 ? '' : codesToString(tokens, bestStart, bestStart + bestLength)
    const searchText = literal !== null ? literal : anchor
    return {
        tokens,
        length,
        literal,
        anchor,
        anchorOffset: bestStart,
        anchorEnd: bestStart + anchor.length,
        searchText,
        searchTable: searchText.length > NATIVE_SEARCH_MAX_LENGTH ? buildFailureTable(searchText) : null,
    }
}

/**
 * Compile a SQL LIKE pattern. `%` matches zero or more characters, `_`
 * matches one character, and a backslash makes the next character a literal.
 */
export function compileLike(pattern, ignoreCase) {
    const tokens = []
    let escaped = false
    for (let i = 0; i < pattern.length; i++) {
        const ch = pattern[i]
        const code = pattern.charCodeAt(i)
        if (escaped) {
            escaped = false
            tokens.push(ignoreCase ? foldCodeUnit(code) : code)
        } else if (ch === '\\') {
            escaped = true
        } else if (ch === '%') {
            // Adjacent `%` tokens are equivalent to one.
            if (tokens[tokens.length - 1] !== ANY_MANY) tokens.push(ANY_MANY)
        } else if (ch === '_') {
            tokens.push(ANY_ONE)
        } else {
            tokens.push(ignoreCase ? foldCodeUnit(code) : code)
        }
    }
    if (escaped) {
        tokens.push(92) // A backslash at the end is a literal backslash.
    }

    const segments = []
    let start = 0
    for (let i = 0; i <= tokens.length; i++) {
        if (i === tokens.length || tokens[i] === ANY_MANY) {
            segments.push(makeSegment(tokens.slice(start, i)))
            start = i + 1
        }
    }
    // `segments` has one entry more than the number of `%` in the pattern.
    // Only the first and the last entry can be empty.
    return { segments, ignoreCase }
}

/**
 * Compare `segment` with `text` at the position `at`. Returns -1 if the
 * segment matches, else the offset in the segment of the first difference.
 * The caller makes sure that the segment fits in the text.
 */
function segmentMismatch(segment, text, at) {
    const tokens = segment.tokens
    for (let i = 0; i < tokens.length; i++) {
        const code = text.charCodeAt(at + i)
        const token = tokens[i]
        if (token === ANY_ONE ? isLineTerminator(code) : token !== code) return i
    }
    return -1
}

/**
 * Compare the parts of `segment` that are not its anchor with `text` at the
 * position `at`. The caller found the anchor at this position, so the anchor
 * is not compared again. Returns 0 if the segment matches, else the number
 * of comparisons that the function made (1 or more).
 */
function mismatchCostOutsideAnchor(segment, text, at) {
    const { tokens, anchorOffset, anchorEnd } = segment
    let cost = 0
    for (let i = 0; i < tokens.length; i++) {
        if (i === anchorOffset) {
            i = anchorEnd - 1
            continue
        }
        cost++
        const code = text.charCodeAt(at + i)
        const token = tokens[i]
        if (token === ANY_ONE ? isLineTerminator(code) : token !== code) return cost
    }
    return 0
}

/**
 * The first position of the literal `segment.searchText` in `text` at or
 * after `from`, or -1. The work is linear in the text length.
 */
function findLiteral(segment, text, from) {
    if (segment.searchTable === null) return text.indexOf(segment.searchText, from)
    return new LiteralSearch(segment.searchText, segment.searchTable, text, from).next()
}

/** True if `segment` matches `text` at the position `at`. The caller makes sure that it fits. */
function segmentMatchesAt(segment, text, at) {
    if (segment.literal !== null) return text.startsWith(segment.literal, at)
    return segmentMismatch(segment, text, at) === -1
}

function workLimitError(maxSteps) {
    return new FlyqlError(
        `${MATCHER_MESSAGES[ERR_LIKE_WORK_LIMIT_EXCEEDED]}: one comparison used more than ${maxSteps} steps ` +
            '(the maxLikeSteps option). Use a shorter pattern or a pattern with less `_`, ' +
            'or pass { maxLikeSteps: 0 } to remove the limit',
    )
}

/**
 * Match `value` against a compiled LIKE pattern.
 *
 * `maxSteps` is the work limit for the search of a segment that mixes
 * literal text and `_`. Zero or less (or `Infinity`) removes the limit.
 * The function throws a FlyqlError when the limit is exceeded.
 */
export function matchLike(compiled, value, maxSteps = DEFAULT_MAX_LIKE_STEPS) {
    const { segments, ignoreCase } = compiled
    const text = ignoreCase ? foldText(value) : value
    const size = text.length
    const first = segments[0]

    if (segments.length === 1) {
        return first.length === size && segmentMatchesAt(first, text, 0)
    }

    const last = segments[segments.length - 1]
    if (first.length + last.length > size) return false
    if (!segmentMatchesAt(first, text, 0)) return false
    const lastStart = size - last.length
    if (!segmentMatchesAt(last, text, lastStart)) return false

    // `%` does not match a line terminator. `terminatorAt` is the position of
    // the first line terminator at or after the position of the last query.
    // The queries go from left to right, so the total scan is linear.
    let terminatorAt = -1
    const nextTerminator = (from) => {
        if (terminatorAt < from) {
            LINE_TERMINATOR.lastIndex = from
            const found = LINE_TERMINATOR.exec(text)
            terminatorAt = found === null ? size : found.index
        }
        return terminatorAt
    }

    const limited = maxSteps > 0 && maxSteps !== Infinity
    let steps = 0
    let pos = first.length

    for (let index = 1; index < segments.length - 1; index++) {
        const segment = segments[index]
        // The text that the `%` before this segment matches cannot have a
        // line terminator, so the segment starts at or before the next one.
        const gapEnd = nextTerminator(pos)
        const maxStart = Math.min(gapEnd, lastStart - segment.length)
        if (maxStart < pos) return false

        let found = -1
        if (segment.literal !== null) {
            found = findLiteral(segment, text, pos)
        } else if (segment.anchor === '') {
            // Only `_`: the segment fits at `pos` or at no position.
            found = pos + segment.length <= gapEnd ? pos : -1
        } else {
            // Find each position of the anchor in one pass over the text,
            // and compare the other parts of the segment at each position.
            const { anchor, anchorOffset, searchTable } = segment
            const search =
                searchTable === null ? null : new LiteralSearch(anchor, searchTable, text, pos + anchorOffset)
            let candidate = pos
            for (;;) {
                const anchorAt = search === null ? text.indexOf(anchor, candidate + anchorOffset) : search.next()
                if (anchorAt === -1) break
                candidate = anchorAt - anchorOffset
                if (candidate > maxStart) break
                const cost = mismatchCostOutsideAnchor(segment, text, candidate)
                if (cost === 0) {
                    found = candidate
                    break
                }
                if (limited) {
                    steps += cost
                    if (steps > maxSteps) throw workLimitError(maxSteps)
                }
                candidate++
            }
        }
        if (found === -1 || found > maxStart) return false
        pos = found + segment.length
    }

    // The last `%` matches the text between `pos` and the last segment.
    return nextTerminator(pos) >= lastStart
}

/** Read the `maxLikeSteps` option. */
export function resolveMaxLikeSteps(value) {
    if (value === null || value === undefined) return DEFAULT_MAX_LIKE_STEPS
    if (typeof value !== 'number' || Number.isNaN(value)) {
        throw new FlyqlError('invalid maxLikeSteps option: expected a number (zero or less removes the limit)')
    }
    return value
}
