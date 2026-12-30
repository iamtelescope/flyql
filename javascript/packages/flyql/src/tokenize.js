import { Parser as QueryParser, CharType as QueryCharType } from './core/index.js'
import { Parser as ColumnsParser, CharType as ColumnsCharType } from './columns/index.js'
import { isDateLiteral } from './core/utils.js'
import { scanTemplate } from './template.js'

const NUMERIC_RE = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/

function isNumericToken(s) {
    return NUMERIC_RE.test(s)
}

function upgradeQueryValue(text) {
    if (text === 'true' || text === 'false') return QueryCharType.BOOLEAN
    if (text === 'null') return QueryCharType.NULL
    if (isNumericToken(text)) return QueryCharType.NUMBER
    if (isDateLiteral(text)) return QueryCharType.DATE
    if (text.length > 0 && (text[0] === "'" || text[0] === '"')) return QueryCharType.STRING
    return QueryCharType.COLUMN
}

/** Split a string token: each correct `${name}` in it is a parameter token. */
function splitTemplates(token, parameterType) {
    const parts = []
    let position = token.start
    let last = 0
    const add = (end, type) => {
        const text = token.text.slice(last, end)
        last = end
        if (!text) return
        const start = position
        position += [...text].length
        parts.push({ text, type, start, end: position })
    }
    for (const part of scanTemplate(token.text)) {
        if (!part.name) continue
        add(part.start, token.type)
        add(part.end, parameterType)
    }
    add(token.text.length, token.type)
    return parts
}

/**
 * Pure tokenizer: groups consecutive parser typed chars of the same CharType
 * into tokens with the shape { text, type, start, end }. Applies the canonical
 * VALUE upgrade in query mode. Appends a trailing ERROR token if the parser
 * halted before consuming the full input.
 *
 * @param {string} text - FlyQL expression
 * @param {object} [options]
 * @param {'query'|'columns'} [options.mode='query']
 * @param {boolean} [options.interpolate=false] - give each `${name}` in a quoted
 *   string a token of its own, with the type of a parameter
 * @returns {Array<{text: string, type: string, start: number, end: number}>}
 */
export function tokenize(text, options = {}) {
    const mode = options.mode || 'query'
    if (!text) return []

    let typedChars
    if (mode === 'columns') {
        const parser = new ColumnsParser({ transformers: true })
        parser.parse(text, false, false)
        typedChars = parser.typedChars || []
    } else {
        const parser = new QueryParser()
        parser.parse(text, false, false)
        typedChars = parser.typedChars || []
    }

    let tokens = []
    let curText = ''
    let curType = null
    let curStart = 0

    for (const [char, charType] of typedChars) {
        if (curType === null) {
            curText = char.value
            curType = charType
            curStart = char.pos
        } else if (charType === curType) {
            curText += char.value
        } else {
            tokens.push({
                text: curText,
                type: curType,
                start: curStart,
                end: curStart + [...curText].length,
            })
            curText = char.value
            curType = charType
            curStart = char.pos
        }
    }
    if (curType !== null) {
        tokens.push({
            text: curText,
            type: curType,
            start: curStart,
            end: curStart + [...curText].length,
        })
    }

    if (mode === 'query') {
        for (const token of tokens) {
            if (token.type === QueryCharType.VALUE) {
                token.type = upgradeQueryValue(token.text)
            }
        }
    }

    if (options.interpolate) {
        const charTypes = mode === 'columns' ? ColumnsCharType : QueryCharType
        const isString = (token) => token.type === charTypes.STRING || token.type === charTypes.ARGUMENT_STRING
        tokens = tokens.flatMap((token) =>
            token.type && isString(token) ? splitTemplates(token, charTypes.PARAMETER) : [token],
        )
    }

    const consumed = tokens.length > 0 ? tokens[tokens.length - 1].end : 0
    // consumed is a code-point offset, so slice and measure the trailing
    // remainder by code point (String indexing/.length count UTF-16 units).
    const codePoints = [...text]
    if (consumed < codePoints.length) {
        tokens.push({
            text: codePoints.slice(consumed).join(''),
            type: mode === 'columns' ? ColumnsCharType.ERROR : QueryCharType.ERROR,
            start: consumed,
            end: codePoints.length,
        })
    }

    return tokens
}
