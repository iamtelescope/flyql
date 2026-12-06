import { KeyParseError } from './exceptions.js'
import { Range } from './range.js'

const HAS_SURROGATE = /[\uD800-\uDFFF]/

/** Number of code points in `text`. */
function codePointLength(text) {
    if (!HAS_SURROGATE.test(text)) return text.length
    let count = 0
    for (const _ch of text) count++
    return count
}

/**
 * Maps a UTF-16 offset in a string to a code point offset. The key parser
 * reads UTF-16 code units, but all ranges are code point offsets, the same
 * unit as the query parser. The two units differ only for a character outside
 * the Basic Multilingual Plane (a surrogate pair), so there is no table for a
 * string without surrogates.
 */
export class CodePointOffsets {
    constructor(text) {
        this.table = null
        if (!HAS_SURROGATE.test(text)) return
        this.table = new Array(text.length + 1)
        let count = 0
        let i = 0
        while (i < text.length) {
            const size = text.codePointAt(i) > 0xffff ? 2 : 1
            for (let j = 0; j < size; j++) this.table[i + j] = count
            i += size
            count++
        }
        this.table[text.length] = count
    }

    /**
     * Code point offset for the UTF-16 offset `pos`. A position after the end
     * of the string (used by some error ranges) keeps its distance from the end.
     */
    at(pos) {
        if (this.table === null || pos < 0) return pos
        const last = this.table.length - 1
        if (pos > last) return this.table[last] + pos - last
        return this.table[pos]
    }
}

/**
 * Transformer — a parsed transformer invocation from a key pipeline
 * (e.g. upper or format("YYYY")). Carries source ranges so tooling
 * can map the AST back to the raw input.
 */
export class Transformer {
    constructor(name, args, range, nameRange, argumentRanges = []) {
        this.name = name
        this.arguments = args
        this.range = range
        this.nameRange = nameRange
        this.argumentRanges = argumentRanges
    }
}

export class Key {
    constructor(segments, raw = null, transformers = [], quotedSegments = null, range = null, segmentRanges = null) {
        this.segments = segments
        this.isSegmented = segments.length > 1
        this.raw = raw !== null ? raw : segments.join('.')
        this.transformers = transformers
        this.quotedSegments = quotedSegments !== null ? quotedSegments : segments.map(() => false)
        if (range === null) {
            range = new Range(0, this.raw.length)
        }
        if (segmentRanges === null) {
            segmentRanges = []
            let off = 0
            for (const seg of segments) {
                segmentRanges.push(new Range(off, off + seg.length))
                off += seg.length + 1
            }
        }
        this.range = range
        this.segmentRanges = segmentRanges
    }
}

export class KeyParser {
    constructor() {
        this.input = ''
        this.pos = 0
        this.baseOffset = 0
        this.offsets = new CodePointOffsets('')
        this.segments = []
        this.quotedSegments = []
        this.segmentRanges = []
        this.currentSegment = ''
        this.currentSegmentQuoted = false
        this.currentSegmentHasContent = false
        this.currentSegmentStart = -1
    }

    peek(offset = 0) {
        const pos = this.pos + offset
        return pos < this.input.length ? this.input[pos] : null
    }

    advance() {
        const char = this.peek()
        this.pos += 1
        return char
    }

    parseEscapeSequence() {
        this.advance() // Skip backslash
        const char = this.peek()

        if (char === "'") {
            this.advance()
            return "'"
        } else if (char === '"') {
            this.advance()
            return '"'
        } else if (char === '\\') {
            this.advance()
            return '\\'
        } else if (char === 'n') {
            this.advance()
            return '\n'
        } else if (char === 't') {
            this.advance()
            return '\t'
        } else if (char !== null) {
            const result = char
            this.advance()
            return result
        } else {
            throw new KeyParseError(
                `Key parsing error: Incomplete escape sequence at position ${this.pos}`,
                new Range(this.baseOffset + this.offsets.at(this.pos), this.baseOffset + this.offsets.at(this.pos) + 1),
            )
        }
    }

    parseQuotedSegment(quoteChar) {
        if (!this.currentSegmentHasContent && this.currentSegmentStart === -1) {
            this.currentSegmentStart = this.pos
        }
        this.advance() // Skip opening quote
        this.currentSegmentQuoted = true

        while (this.peek() !== null) {
            const char = this.peek()

            if (char === '\\') {
                this.currentSegment += this.parseEscapeSequence()
            } else if (char === quoteChar) {
                this.advance()
                return
            } else {
                const c = this.advance()
                if (c !== null) {
                    this.currentSegment += c
                }
            }
        }

        throw new KeyParseError(
            `Key parsing error: Unterminated quoted segment starting at position ${this.pos}`,
            new Range(this.baseOffset + this.offsets.at(this.pos), this.baseOffset + this.offsets.at(this.pos)),
        )
    }

    parseNormalSegment() {
        while (this.peek() !== null) {
            const char = this.peek()

            if (char === '.') {
                return
            } else if (char === "'") {
                this.parseQuotedSegment("'")
                this.currentSegmentHasContent = true
            } else if (char === '"') {
                this.parseQuotedSegment('"')
                this.currentSegmentHasContent = true
            } else if (char === '\\') {
                if (this.currentSegmentStart === -1) {
                    this.currentSegmentStart = this.pos
                }
                this.currentSegment += this.parseEscapeSequence()
                this.currentSegmentHasContent = true
            } else {
                if (this.currentSegmentStart === -1) {
                    this.currentSegmentStart = this.pos
                }
                const c = this.advance()
                if (c !== null) {
                    this.currentSegment += c
                }
                this.currentSegmentHasContent = true
            }
        }
    }

    parse(keyString, baseOffset = 0) {
        this.input = keyString
        this.pos = 0
        this.baseOffset = baseOffset
        this.offsets = new CodePointOffsets(keyString)
        this.segments = []
        this.quotedSegments = []
        this.segmentRanges = []
        this.currentSegment = ''
        this.currentSegmentQuoted = false
        this.currentSegmentHasContent = false
        this.currentSegmentStart = -1

        const keyRange = new Range(baseOffset, baseOffset + codePointLength(keyString))

        if (!this.input) {
            return new Key([], this.input, [], [], keyRange, [])
        }

        while (this.pos < this.input.length) {
            const segStartBefore = this.pos
            this.parseNormalSegment()
            const segEnd = this.pos

            let segStart
            if (this.currentSegmentStart === -1) {
                segStart = this.baseOffset + this.offsets.at(segStartBefore)
            } else {
                segStart = this.baseOffset + this.offsets.at(this.currentSegmentStart)
            }

            this.segments.push(this.currentSegment)
            this.quotedSegments.push(this.currentSegmentQuoted)
            this.segmentRanges.push(new Range(segStart, this.baseOffset + this.offsets.at(segEnd)))
            this.currentSegment = ''
            this.currentSegmentQuoted = false
            this.currentSegmentHasContent = false
            this.currentSegmentStart = -1

            if (this.peek() === '.') {
                this.advance()
                if (this.pos >= this.input.length) {
                    this.segments.push('')
                    this.quotedSegments.push(false)
                    this.segmentRanges.push(
                        new Range(
                            this.baseOffset + this.offsets.at(this.pos),
                            this.baseOffset + this.offsets.at(this.pos),
                        ),
                    )
                }
            }
        }

        return new Key(this.segments, this.input, [], this.quotedSegments, keyRange, this.segmentRanges)
    }
}

function parseTransformerArguments(argsStr, baseOffset) {
    const args = []
    const ranges = []
    const offsets = new CodePointOffsets(argsStr)
    let i = 0
    while (i < argsStr.length) {
        while (i < argsStr.length && argsStr[i] === ' ') i++
        if (i >= argsStr.length) break

        const argStart = i
        if (argsStr[i] === '"' || argsStr[i] === "'") {
            const quote = argsStr[i]
            i++
            let val = ''
            while (i < argsStr.length && argsStr[i] !== quote) {
                if (argsStr[i] === '\\' && i + 1 < argsStr.length) {
                    i++
                    if (argsStr[i] === 't') val += '\t'
                    else if (argsStr[i] === 'n') val += '\n'
                    else val += argsStr[i]
                } else {
                    val += argsStr[i]
                }
                i++
            }
            if (i < argsStr.length) {
                i++ // skip closing quote
            } else {
                throw new KeyParseError(
                    'unclosed string in transformer arguments',
                    new Range(baseOffset + offsets.at(argStart), baseOffset + offsets.at(i)),
                )
            }
            const argEnd = i
            args.push(val)
            ranges.push(new Range(baseOffset + offsets.at(argStart), baseOffset + offsets.at(argEnd)))
        } else {
            let val = ''
            while (i < argsStr.length && argsStr[i] !== ',' && argsStr[i] !== ' ') {
                val += argsStr[i]
                i++
            }
            const argEnd = i
            const num = Number(val)
            args.push(val !== '' && !isNaN(num) ? num : val)
            ranges.push(new Range(baseOffset + offsets.at(argStart), baseOffset + offsets.at(argEnd)))
        }
        while (i < argsStr.length && (argsStr[i] === ' ' || argsStr[i] === ',')) i++
    }
    return { args, ranges }
}

function parseTransformerSpec(spec, baseOffset) {
    const parenIndex = spec.indexOf('(')
    const specLength = codePointLength(spec)
    if (parenIndex === -1) {
        return new Transformer(
            spec,
            [],
            new Range(baseOffset, baseOffset + specLength),
            new Range(baseOffset, baseOffset + specLength),
            [],
        )
    }
    const name = spec.substring(0, parenIndex)
    const nameLength = codePointLength(name)
    const closeIndex = spec.lastIndexOf(')')
    if (closeIndex === -1) {
        const partialArgsStr = spec.substring(parenIndex + 1)
        const { args, ranges } =
            partialArgsStr.length > 0
                ? parseTransformerArguments(partialArgsStr, baseOffset + nameLength + 1)
                : { args: [], ranges: [] }
        return new Transformer(
            name,
            args,
            new Range(baseOffset, baseOffset + specLength),
            new Range(baseOffset, baseOffset + nameLength),
            ranges,
        )
    }
    const argsStr = spec.substring(parenIndex + 1, closeIndex)
    const { args, ranges } = parseTransformerArguments(argsStr, baseOffset + nameLength + 1)
    return new Transformer(
        name,
        args,
        new Range(baseOffset, baseOffset + specLength),
        new Range(baseOffset, baseOffset + nameLength),
        ranges,
    )
}

/** Split a key at each `|` that is not in quotes and not escaped. */
function splitPipeline(keyString) {
    if (!keyString.includes('|')) return [keyString]
    const parts = []
    let start = 0
    let quote = ''
    for (let i = 0; i < keyString.length; i++) {
        const char = keyString[i]
        if (char === '\\') {
            i++
        } else if (quote) {
            if (char === quote) quote = ''
        } else if (char === "'" || char === '"') {
            quote = char
        } else if (char === '|') {
            parts.push(keyString.slice(start, i))
            start = i + 1
        }
    }
    parts.push(keyString.slice(start))
    return parts
}

const UNQUOTED_SEGMENT = /^[A-Za-z0-9_/:@-]+$/
const RESERVED_SEGMENTS = new Set(['and', 'or', 'not', 'in', 'has', 'like', 'ilike'])
const SEGMENT_ESCAPES = { '\\': '\\\\', "'": "\\'", '\n': '\\n', '\t': '\\t' }

/**
 * Return one key segment as FlyQL text, in quotes when it needs them.
 *
 * A segment stays as it is when it has only ASCII letters, digits and
 * `_ - / : @`, and it is not a reserved word. Each other segment is put in
 * single quotes with backslash, single quote, newline and tab escaped. The
 * result is the same in each FlyQL implementation.
 */
export function formatKeySegment(segment) {
    if (UNQUOTED_SEGMENT.test(segment) && !RESERVED_SEGMENTS.has(segment.toLowerCase())) {
        return segment
    }
    return "'" + segment.replace(/[\\'\n\t]/g, (char) => SEGMENT_ESCAPES[char]) + "'"
}

/**
 * Build a key from its segments. This is the inverse of key parsing: the
 * result parses back to the same segments in a filter and in a columns
 * expression.
 */
export function formatKey(segments) {
    return segments.map(formatKeySegment).join('.')
}

export function parseKey(keyString, baseOffset = 0) {
    const parts = splitPipeline(keyString)
    const baseKeyString = parts[0]
    const transformerSpecs = parts.length > 1 ? parts.slice(1) : []

    const parser = new KeyParser()
    const key = parser.parse(baseKeyString, baseOffset)

    if (transformerSpecs.length > 0) {
        let runningOffset = baseOffset + codePointLength(baseKeyString) + 1
        key.transformers = transformerSpecs.map((spec) => {
            const parsed = parseTransformerSpec(spec, runningOffset)
            if (!parsed.name) {
                throw new KeyParseError(
                    'empty transformer name in key',
                    new Range(runningOffset, runningOffset + codePointLength(spec)),
                )
            }
            runningOffset += codePointLength(spec) + 1
            return parsed
        })
        key.raw = keyString
        key.range = new Range(baseOffset, baseOffset + codePointLength(keyString))
    }

    return key
}
