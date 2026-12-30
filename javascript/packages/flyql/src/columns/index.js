import { Parser } from './parser.js'
import { ParsedColumn } from './column.js'
import { ParserError } from './exceptions.js'
import { parseKey } from '../core/key.js'
import { KeyParseError } from '../core/exceptions.js'
import { Range } from '../core/range.js'
import { COLUMNS_ERR_INVALID_COLUMN_NAME, COLUMNS_PARSER_REGISTRY } from '../errors_generated.js'

/**
 * Keep the range of a key parse error inside the column name. The key parser
 * reports an error at the end of the name one position after it.
 */
function rangeInName(errorRange, nameRange) {
    if (!nameRange || !errorRange) return errorRange || nameRange
    const start = Math.min(Math.max(errorRange.start, nameRange.start), nameRange.end - 1)
    const end = Math.min(Math.max(errorRange.end, start + 1), nameRange.end)
    return new Range(start, end)
}
import { CharType, TRANSFORMER_OPERATOR, COLUMNS_DELIMITER } from './constants.js'
import { State } from './state.js'
import { validateColumns, validateColumnNames } from './validation.js'
import { diagnose } from './validator.js'
import { serialize } from './serializer.js'
import { bindParams, parameters } from './parameters.js'

export function parse(text, capabilities) {
    const parser = new Parser(capabilities)
    parser.parse(text)
    const columns = []
    for (const columnDict of parser.columns) {
        // The base offset makes the segment ranges positions in `text`.
        const nameRange = columnDict.nameRange || null
        let key
        try {
            key = parseKey(columnDict.name, nameRange ? nameRange.start : 0)
        } catch (err) {
            if (!(err instanceof KeyParseError)) throw err
            throw new ParserError(
                err.message,
                COLUMNS_ERR_INVALID_COLUMN_NAME,
                COLUMNS_PARSER_REGISTRY[COLUMNS_ERR_INVALID_COLUMN_NAME] ?? null,
                rangeInName(err.range, nameRange),
            )
        }
        const alias = columnDict.alias
        const transformerRanges = columnDict.transformers.map((t) => ({
            nameRange: t.nameRange || null,
            argumentRanges: t.argumentRanges || [],
        }))
        const rendererDicts = columnDict.renderers || []
        const rendererRanges = rendererDicts.map((r) => ({
            nameRange: r.nameRange || null,
            argumentRanges: r.argumentRanges || [],
        }))
        columns.push(
            new ParsedColumn(columnDict.name, columnDict.transformers, alias, key, alias || '', {
                nameRange,
                transformerRanges,
                segmentRanges: nameRange ? key.segmentRanges : null,
                renderers: rendererDicts,
                rendererRanges,
            }),
        )
    }
    return columns
}

export function parseToDicts(text, capabilities) {
    return parse(text, capabilities).map((col) => col.asDict())
}

export function parseToJson(text, capabilities) {
    return JSON.stringify(parseToDicts(text, capabilities))
}

export { COLUMNS_ERR_UNEXPECTED_END_OF_QUOTED_ARG } from '../errors_generated.js'
export {
    Parser,
    ParsedColumn,
    ParserError,
    CharType,
    State,
    TRANSFORMER_OPERATOR,
    COLUMNS_DELIMITER,
    validateColumns,
    validateColumnNames,
    diagnose,
    serialize,
    bindParams,
    parameters,
}
