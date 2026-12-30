import { Char } from './char.js'
import { State } from './state.js'
import { ParserError } from './exceptions.js'
import { parseParameter } from './parameters.js'
import {
    ESCAPE_SEQUENCES,
    DOUBLE_QUOTE,
    SINGLE_QUOTE,
    BACKSLASH,
    NEWLINE,
    VALID_ALIAS_OPERATOR,
    CharType,
} from './constants.js'
import { Range } from '../core/range.js'
import { CodePointOffsets } from '../core/key.js'

// Strict numeric classifiers for unquoted transformer/renderer arguments.
// Deliberately stricter than parseInt / parseFloat so that values like
// '2abc', 'Infinity', '1e5', '.5' fall through to the field-reference branch.
const INT_RE = /^-?\d+$/
const FLOAT_RE = /^-?(?:\d+\.\d+|\d+\.|\.\d+)$/
import {
    COLUMNS_ERR_EXPECTED_CLOSING_PAREN,
    COLUMNS_ERR_INVALID_CHAR_AFTER_ARGS,
    COLUMNS_ERR_INVALID_CHAR_EXPECT_ALIAS_OPERATOR,
    COLUMNS_ERR_INVALID_CHAR_EXPECT_COLUMN,
    COLUMNS_ERR_INVALID_CHAR_EXPECTED_ALIAS_DELIMITER,
    COLUMNS_ERR_INVALID_CHAR_EXPECTED_ALIAS_OPERATOR,
    COLUMNS_ERR_INVALID_CHAR_IN_ARGS,
    COLUMNS_ERR_INVALID_CHAR_IN_COLUMN,
    COLUMNS_ERR_INVALID_COLUMN_NAME,
    COLUMNS_ERR_INVALID_TRANSFORMER_OR_RENDERER,
    COLUMNS_ERR_MAX_TRANSFORMERS_EXCEEDED,
    COLUMNS_ERR_RENDERER_REQUIRES_ALIAS,
    COLUMNS_ERR_RENDERERS_NOT_ENABLED,
    COLUMNS_ERR_TRANSFORMERS_NOT_ENABLED,
    COLUMNS_ERR_UNEXPECTED_END_EXPECTED_ALIAS_VALUE,
    COLUMNS_ERR_UNEXPECTED_END_OF_ALIAS_OPERATOR,
    COLUMNS_ERR_UNEXPECTED_END_OF_ARGS_LIST,
    COLUMNS_ERR_UNEXPECTED_END_OF_QUOTED_ARG,
    COLUMNS_PARSER_REGISTRY,
} from '../errors_generated.js'

export class Parser {
    constructor(capabilities) {
        // `maxTransformers` is the maximum number of transformers of one
        // column. Values `<= 0` disable the limit.
        const defaults = { transformers: false, renderers: false, maxTransformers: 100 }
        this.capabilities = { ...defaults, ...capabilities }
        this.capabilities.maxTransformers ??= defaults.maxTransformers
        this.line = 0
        this.linePos = 0
        this.char = null
        this.state = State.EXPECT_COLUMN
        this.errorText = ''
        this.errno = 0
        this.column = ''
        this.alias = ''
        this.aliasOperator = ''
        this.transformer = ''
        this.transformerArgument = ''
        this.transformerArgumentType = 'auto'
        this.transformers = []
        this.transformerArguments = []
        this.renderer = ''
        this.rendererArgument = ''
        this.rendererArgumentType = 'auto'
        this.renderers = []
        this.rendererArguments = []
        this.columns = []
        this.text = ''
        this.typedChars = []
        this.errorRange = null
        // Source range of the column name. The name is kept as source text
        // (quotes and escapes included): the key parser reads it later.
        this._columnStart = -1
        this._columnEnd = -1
        // The quote character of the quoted segment that is open, or ''.
        this._columnQuote = ''
        // Source offset after the current char. It is not always pos + 1: an
        // escape sequence is two source characters.
        this._charEnd = 0
        this._offsets = new CodePointOffsets('')
        this._transformerStart = -1
        this._transformerArgStart = -1
        this._transformerArgRanges = []
        this._transformerArgKinds = []
        // The first transformer above the limit.
        this._extraTransformer = null
        this._rendererStart = -1
        this._rendererArgStart = -1
        this._rendererArgRanges = []
        this._rendererArgKinds = []
    }

    _reclassifyTypedChars(startPos, endPos, charType) {
        for (let k = this.typedChars.length - 1; k >= 0; k--) {
            const entry = this.typedChars[k]
            const pos = entry[0].pos
            if (pos < startPos) break
            if (pos < endPos) {
                entry[1] = charType
            }
        }
    }

    trackChar(charType) {
        if (this.char) {
            this.typedChars.push([this.char, charType])
        }
    }

    setText(text) {
        this.text = text
        this._offsets = new CodePointOffsets(text)
    }

    /**
     * A range from two UTF-16 offsets. The parser reads UTF-16 code units, but
     * a range is in code points, the same unit as the query parser.
     */
    _range(start, end) {
        return new Range(this._offsets.at(start), this._offsets.at(end))
    }

    storeColumn() {
        const nameRange = this._columnStart >= 0 ? this._range(this._columnStart, this._columnEnd) : null
        this.columns.push({
            name: this.column,
            transformers: this.transformers,
            renderers: [...this.renderers],
            alias: this.alias || null,
            nameRange,
        })
        this.resetData()
    }

    storeTransformer() {
        const nameRange =
            this._transformerStart >= 0
                ? this._range(this._transformerStart, this._transformerStart + this.transformer.length)
                : null
        this.transformers.push({
            name: this.transformer,
            arguments: this.transformerArguments,
            nameRange,
            argumentRanges: this._transformerArgRanges,
            argumentKinds: this._transformerArgKinds,
            quotedArguments: this._transformerArgKinds.map((kind) => kind === 'str'),
        })
        const limit = this.capabilities.maxTransformers
        if (limit > 0 && this.transformers.length > limit) this._extraTransformer ??= nameRange
        this.resetTransformer()
    }

    /**
     * The value, the kind and the end of an argument. For a parameter that is
     * not correct, it sets the error state and returns null.
     */
    _convertArgument(raw, start, quoted) {
        if (quoted) {
            // char.pos is the position of the closing quote.
            return { value: raw, kind: 'str', end: this.char ? this.char.pos + 1 : start + raw.length + 2 }
        }
        if (raw.startsWith('$')) {
            // The name is the source text: `raw` does not have the characters
            // that the parser ignores.
            const atEnd = !this.char || ![',', ')'].includes(this.char.value)
            const text = this.text.slice(start, atEnd ? undefined : this.char.pos).replace(/[ \n]+$/, '')
            const end = start + text.length
            const { param, message, errno } = parseParameter(text)
            if (!param) {
                this.setErrorState(message, errno)
                this.errorRange = this._range(start, end)
                return null
            }
            return { value: param, kind: 'param', end, charType: CharType.PARAMETER }
        }
        const end = start + raw.length
        if (INT_RE.test(raw)) {
            return { value: parseInt(raw, 10), kind: 'int', end, charType: CharType.ARGUMENT_NUMBER }
        }
        if (FLOAT_RE.test(raw)) {
            return { value: parseFloat(raw), kind: 'float', end, charType: CharType.ARGUMENT_NUMBER }
        }
        return { value: raw, kind: 'col', end, charType: CharType.ARGUMENT_COLUMN }
    }

    storeArgument() {
        const start = this._transformerArgStart
        const arg = this._convertArgument(this.transformerArgument, start, this.transformerArgumentType === 'str')
        if (!arg) return
        this.transformerArguments.push(arg.value)
        this._transformerArgKinds.push(arg.kind)
        if (start >= 0) {
            this._transformerArgRanges.push(this._range(start, arg.end))
            if (arg.charType) this._reclassifyTypedChars(start, arg.end, arg.charType)
        }
        this.resetTransformerArgument()
    }

    storeRenderer() {
        const nameRange =
            this._rendererStart >= 0
                ? this._range(this._rendererStart, this._rendererStart + this.renderer.length)
                : null
        this.renderers.push({
            name: this.renderer,
            arguments: this.rendererArguments,
            nameRange,
            argumentRanges: this._rendererArgRanges,
            argumentKinds: this._rendererArgKinds,
            quotedArguments: this._rendererArgKinds.map((kind) => kind === 'str'),
        })
        this.resetRenderer()
    }

    storeRendererArgument() {
        const start = this._rendererArgStart
        const arg = this._convertArgument(this.rendererArgument, start, this.rendererArgumentType === 'str')
        if (!arg) return
        this.rendererArguments.push(arg.value)
        this._rendererArgKinds.push(arg.kind)
        if (start >= 0) {
            this._rendererArgRanges.push(this._range(start, arg.end))
            if (arg.charType) this._reclassifyTypedChars(start, arg.end, arg.charType)
        }
        this.resetRendererArgument()
    }

    resetRenderer() {
        this.renderer = ''
        this.rendererArguments = []
        this.rendererArgument = ''
        this._rendererStart = -1
        this._rendererArgStart = -1
        this._rendererArgRanges = []
        this._rendererArgKinds = []
    }

    resetRenderers() {
        this.renderers = []
    }

    resetRendererArgument() {
        this.rendererArgument = ''
        this.rendererArgumentType = 'auto'
        this._rendererArgStart = -1
    }

    extendRenderer() {
        if (this.char) {
            if (this._rendererStart < 0) {
                this._rendererStart = this.char.pos
            }
            this.renderer += this.char.value
            this.trackChar(CharType.RENDERER)
        }
    }

    extendRendererArgument(charType = CharType.RENDERER_ARGUMENT) {
        if (this.char) {
            if (this._rendererArgStart < 0) {
                this._rendererArgStart = this.char.pos
            }
            this.rendererArgument += this.char.value
            this.trackChar(charType)
        }
    }

    setChar(char) {
        this.char = char
    }

    setState(state) {
        this.state = state
    }

    resetTransformer() {
        this.transformer = ''
        this.transformerArguments = []
        this.transformerArgument = ''
        this._transformerStart = -1
        this._transformerArgStart = -1
        this._transformerArgRanges = []
        this._transformerArgKinds = []
    }

    resetColumn() {
        this.column = ''
    }

    resetAliasOperator() {
        this.aliasOperator = ''
    }

    resetAlias() {
        this.alias = ''
    }

    resetTransformers() {
        this.transformers = []
    }

    resetTransformerArgument() {
        this.transformerArgument = ''
        this.transformerArgumentType = 'auto'
        this._transformerArgStart = -1
    }

    resetData() {
        this.resetColumn()
        this.resetAlias()
        this.resetTransformer()
        this.resetTransformers()
        this.resetRenderer()
        this.resetRenderers()
        this.resetAliasOperator()
        this._columnStart = -1
        this._columnEnd = -1
        this._columnQuote = ''
    }

    setErrorState(errorText, errno) {
        this.state = State.ERROR
        this.errorText = errorText
        this.errno = errno
        if (this.char) {
            this.errorRange = this._range(this.char.pos, this._charEnd)
            this.errorText += ` [char ${this.char.value} at pos ${this.char.pos}], errno=${errno}`
        } else {
            this.errorRange = new Range(0, 0)
        }
    }

    _checkTransformerLimit() {
        if (!this._extraTransformer || this.state === State.ERROR) return
        this.setErrorState(
            `maximum number of transformers exceeded (${this.capabilities.maxTransformers})`,
            COLUMNS_ERR_MAX_TRANSFORMERS_EXCEEDED,
        )
        this.errorRange = this._extraTransformer
    }

    _newError() {
        const entry = COLUMNS_PARSER_REGISTRY[this.errno] ?? null
        return new ParserError(this.errorText, this.errno, entry, this.errorRange)
    }

    extendColumn() {
        if (this.char) {
            if (this._columnStart < 0) {
                this._columnStart = this.char.pos
            }
            this.column += this.text.slice(this.char.pos, this._charEnd)
            this._columnEnd = this._charEnd
            this.trackChar(CharType.COLUMN)
        }
    }

    /** Add `size` source characters to the column name as they are. */
    takeColumnChars(start, size) {
        for (let pos = start; pos < start + size; pos++) {
            this.setChar(new Char(this.text[pos], pos, this.line, this.linePos))
            this._charEnd = pos + 1
            this.extendColumn()
            if (this.text[pos] === NEWLINE) {
                this.line += 1
                this.linePos = 0
            } else {
                this.linePos += 1
            }
        }
    }

    openColumnQuote() {
        if (this.char && (this.char.isSingleQuote() || this.char.isDoubleQuote())) {
            this._columnQuote = this.char.value
        }
    }

    extendTransformer() {
        if (this.char) {
            if (this._transformerStart < 0) {
                this._transformerStart = this.char.pos
            }
            this.transformer += this.char.value
            this.trackChar(CharType.TRANSFORMER)
        }
    }

    extendTransformerArgument(charType = CharType.ARGUMENT) {
        if (this.char) {
            if (this._transformerArgStart < 0) {
                this._transformerArgStart = this.char.pos
            }
            this.transformerArgument += this.char.value
            this.trackChar(charType)
        }
    }

    extendAlias() {
        if (this.char) {
            this.alias += this.char.value
            this.trackChar(CharType.ALIAS)
        }
    }

    extendAliasOperator() {
        if (this.char) {
            this.aliasOperator += this.char.value
        }
    }

    parse(text, raiseError = true, ignoreLastChar = false) {
        this.setText(text)
        this.raiseError = raiseError
        this.ignoreLastChar = ignoreLastChar

        let i = 0
        while (i < text.length) {
            let parsedNewline = false
            if (this.state === State.ERROR) {
                break
            }

            if (this.state === State.COLUMN && this._columnQuote) {
                // Inside a quoted segment of a column name each character is
                // part of the name. A backslash keeps the next character.
                const size = text[i] === BACKSLASH && i + 1 < text.length ? 2 : 1
                this.takeColumnChars(i, size)
                if (size === 1 && text[i] === this._columnQuote) {
                    this._columnQuote = ''
                }
                i += size
                continue
            }

            if (
                (this.state === State.EXPECT_COLUMN || this.state === State.COLUMN) &&
                text[i] === BACKSLASH &&
                i + 1 < text.length &&
                (text[i + 1] === SINGLE_QUOTE || text[i + 1] === DOUBLE_QUOTE)
            ) {
                // An escaped quote outside quotes does not open a segment.
                this.takeColumnChars(i, 2)
                this.setState(State.COLUMN)
                i += 2
                continue
            }

            this.setChar(new Char(text[i], i, this.line, this.linePos))

            if (this.char.isBackslash()) {
                if (i + 1 < text.length) {
                    const nextChar = text[i + 1]
                    if (nextChar && ESCAPE_SEQUENCES[nextChar]) {
                        parsedNewline = true
                        this.setChar(new Char(ESCAPE_SEQUENCES[nextChar], i, this.line, this.linePos))
                        i += 1
                    }
                }
            }
            this._charEnd = i + 1

            if (this.char.isNewline() && !parsedNewline) {
                this.trackChar(CharType.SPACE)
                this.line += 1
                this.linePos = 0
                i += 1
                continue
            }

            if (this.state === State.EXPECT_COLUMN) {
                this.inStateExpectColumn()
            } else if (this.state === State.COLUMN) {
                this.inStateColumn()
            } else if (this.state === State.EXPECT_ALIAS) {
                this.inStateExpectAlias()
            } else if (this.state === State.EXPECT_ALIAS_OPERATOR) {
                this.inStateExpectAliasOperator()
            } else if (this.state === State.EXPECT_ALIAS_DELIMITER) {
                this.inStateExpectAliasDelimiter()
            } else if (this.state === State.EXPECT_TRANSFORMER) {
                this.inStateExpectTransformer()
            } else if (this.state === State.EXPECT_TRANSFORMER_ARGUMENT) {
                this.inStateExpectTransformerArgument()
            } else if (this.state === State.TRANSFORMER) {
                this.inStateTransformer()
            } else if (this.state === State.TRANSFORMER_ARGUMENT) {
                this.inStateTransformerArgument()
            } else if (this.state === State.TRANSFORMER_COMPLETE) {
                this.inStateTransformerComplete()
            } else if (this.state === State.TRANSFORMER_ARGUMENT_DOUBLE_QUOTED) {
                this.inStateTransformerArgumentDoubleQuoted()
            } else if (this.state === State.TRANSFORMER_ARGUMENT_SINGLE_QUOTED) {
                this.inStateTransformerArgumentSingleQuoted()
            } else if (this.state === State.EXPECT_TRANSFORMER_ARGUMENT_DELIMITER) {
                this.inStateExpectTransformerArgumentDelimiter()
            } else if (this.state === State.EXPECT_RENDERER) {
                this.inStateExpectRenderer()
            } else if (this.state === State.RENDERER) {
                this.inStateRenderer()
            } else if (this.state === State.RENDERER_COMPLETE) {
                this.inStateRendererComplete()
            } else if (this.state === State.EXPECT_RENDERER_ARGUMENT) {
                this.inStateExpectRendererArgument()
            } else if (this.state === State.RENDERER_ARGUMENT) {
                this.inStateRendererArgument()
            } else if (this.state === State.RENDERER_ARGUMENT_DOUBLE_QUOTED) {
                this.inStateRendererArgumentDoubleQuoted()
            } else if (this.state === State.RENDERER_ARGUMENT_SINGLE_QUOTED) {
                this.inStateRendererArgumentSingleQuoted()
            } else if (this.state === State.EXPECT_RENDERER_ARGUMENT_DELIMITER) {
                this.inStateExpectRendererArgumentDelimiter()
            } else {
                throw new Error(`unreachable: unexpected columns parser state ${this.state}`)
            }
            this._checkTransformerLimit()
            i += 1
            this.linePos += 1
        }

        if (this.state === State.ERROR && this.raiseError) {
            throw this._newError()
        }

        if (!this.ignoreLastChar) {
            this.inStateLastChar()
            this._checkTransformerLimit()
        }

        if (this.state === State.ERROR && this.raiseError) {
            throw this._newError()
        }
    }

    inStateLastChar() {
        if (this.state === State.COLUMN) {
            if (this._columnQuote) {
                this.setErrorState('unexpected end of quoted column name', COLUMNS_ERR_INVALID_COLUMN_NAME)
            } else {
                this.storeColumn()
            }
        } else if (this.state === State.EXPECT_COLUMN) {
            return
        } else if (this.state === State.EXPECT_ALIAS) {
            if (this.alias) {
                this.alias = this.alias.replace(/ +$/, '')
                this.storeColumn()
            } else {
                this.setErrorState(
                    'unexpected end of alias. Expected alias value',
                    COLUMNS_ERR_UNEXPECTED_END_OF_ALIAS_OPERATOR,
                )
            }
        } else if (this.state === State.EXPECT_ALIAS_OPERATOR) {
            if (this.aliasOperator) {
                this.setErrorState(
                    'unexpected end of alias. Expected alias value',
                    COLUMNS_ERR_UNEXPECTED_END_EXPECTED_ALIAS_VALUE,
                )
            } else {
                this.storeColumn()
            }
        } else if (this.state === State.EXPECT_ALIAS_DELIMITER) {
            this.setErrorState(
                'unexpected end of alias. Expected alias value',
                COLUMNS_ERR_UNEXPECTED_END_EXPECTED_ALIAS_VALUE,
            )
        } else if (this.state === State.TRANSFORMER) {
            if (this.transformer) {
                this.storeTransformer()
            }
            if (this.column) {
                this.storeColumn()
            }
        } else if (this.state === State.TRANSFORMER_COMPLETE) {
            this.storeTransformer()
            this.storeColumn()
        } else if (
            this.state === State.TRANSFORMER_ARGUMENT_DOUBLE_QUOTED ||
            this.state === State.TRANSFORMER_ARGUMENT_SINGLE_QUOTED
        ) {
            this.setErrorState('unexpected end of quoted argument value', COLUMNS_ERR_UNEXPECTED_END_OF_QUOTED_ARG)
        } else if (this.state === State.EXPECT_TRANSFORMER_ARGUMENT_DELIMITER) {
            this.setErrorState('unexpected end of arguments list', COLUMNS_ERR_UNEXPECTED_END_OF_ARGS_LIST)
        } else if (this.state === State.EXPECT_TRANSFORMER_ARGUMENT) {
            this.setErrorState('expected closing parenthesis', COLUMNS_ERR_EXPECTED_CLOSING_PAREN)
        } else if (this.state === State.TRANSFORMER_ARGUMENT) {
            if (this.transformerArgument.startsWith('${')) {
                this.storeArgument()
                if (this.state === State.ERROR) return
            }
            this.setErrorState('expected closing parenthesis', COLUMNS_ERR_EXPECTED_CLOSING_PAREN)
        } else if (this.state === State.EXPECT_TRANSFORMER) {
            this.setErrorState('expected transformer after operator', COLUMNS_ERR_INVALID_TRANSFORMER_OR_RENDERER)
        } else if (this.state === State.RENDERER) {
            if (this.renderer) {
                this.storeRenderer()
            }
            if (this.column) {
                this.storeColumn()
            }
        } else if (this.state === State.RENDERER_COMPLETE) {
            this.storeRenderer()
            this.storeColumn()
        } else if (
            this.state === State.RENDERER_ARGUMENT_DOUBLE_QUOTED ||
            this.state === State.RENDERER_ARGUMENT_SINGLE_QUOTED
        ) {
            this.setErrorState('unexpected end of quoted argument value', COLUMNS_ERR_UNEXPECTED_END_OF_QUOTED_ARG)
        } else if (this.state === State.EXPECT_RENDERER_ARGUMENT_DELIMITER) {
            this.setErrorState('unexpected end of arguments list', COLUMNS_ERR_UNEXPECTED_END_OF_ARGS_LIST)
        } else if (this.state === State.EXPECT_RENDERER_ARGUMENT) {
            this.setErrorState('expected closing parenthesis', COLUMNS_ERR_EXPECTED_CLOSING_PAREN)
        } else if (this.state === State.RENDERER_ARGUMENT) {
            if (this.rendererArgument.startsWith('${')) {
                this.storeRendererArgument()
                if (this.state === State.ERROR) return
            }
            this.setErrorState('expected closing parenthesis', COLUMNS_ERR_EXPECTED_CLOSING_PAREN)
        } else if (this.state === State.EXPECT_RENDERER) {
            this.setErrorState('expected renderer after operator', COLUMNS_ERR_INVALID_TRANSFORMER_OR_RENDERER)
        }
    }

    inStateExpectColumn() {
        if (!this.char) return
        if (this.char.isSpace()) {
            this.trackChar(CharType.SPACE)
            return
        } else if (this.char.isColumnValue()) {
            this.extendColumn()
            this.openColumnQuote()
            this.setState(State.COLUMN)
        } else {
            this.trackChar(CharType.ERROR)
            this.setErrorState('invalid character', COLUMNS_ERR_INVALID_CHAR_EXPECT_COLUMN)
        }
    }

    inStateColumn() {
        if (!this.char) return
        if (this.char.isSpace()) {
            this.trackChar(CharType.SPACE)
            this.setState(State.EXPECT_ALIAS_OPERATOR)
        } else if (this.char.isColumnValue()) {
            this.extendColumn()
            this.openColumnQuote()
        } else if (this.char.isColumnsDelimiter()) {
            this.trackChar(CharType.OPERATOR)
            this.setState(State.EXPECT_COLUMN)
            this.storeColumn()
        } else if (this.char.isTransformerOperator()) {
            if (!this.capabilities.transformers) {
                this.trackChar(CharType.ERROR)
                this.setErrorState('transformers are not enabled', COLUMNS_ERR_TRANSFORMERS_NOT_ENABLED)
                return
            }
            this.trackChar(CharType.OPERATOR)
            this.setState(State.EXPECT_TRANSFORMER)
        } else {
            this.trackChar(CharType.ERROR)
            this.setErrorState('invalid character', COLUMNS_ERR_INVALID_CHAR_IN_COLUMN)
        }
    }

    inStateExpectTransformer() {
        if (!this.char) return
        if (this.char.isTransformerValue()) {
            this.extendTransformer()
            this.setState(State.TRANSFORMER)
        } else {
            this.trackChar(CharType.ERROR)
            this.setErrorState('invalid character, expected transformer', COLUMNS_ERR_INVALID_TRANSFORMER_OR_RENDERER)
        }
    }

    inStateTransformer() {
        if (!this.char) return
        if (this.char.isTransformerValue()) {
            this.extendTransformer()
        } else if (this.char.isColumnsDelimiter()) {
            this.trackChar(CharType.OPERATOR)
            this.storeTransformer()
            this.storeColumn()
            this.setState(State.EXPECT_COLUMN)
        } else if (this.char.isTransformerOperator()) {
            this.trackChar(CharType.OPERATOR)
            this.storeTransformer()
            this.setState(State.EXPECT_TRANSFORMER)
        } else if (this.char.isSpace()) {
            this.trackChar(CharType.SPACE)
            this.storeTransformer()
            this.setState(State.EXPECT_ALIAS_OPERATOR)
        } else if (this.char.isBracketOpen()) {
            this.trackChar(CharType.OPERATOR)
            this.setState(State.EXPECT_TRANSFORMER_ARGUMENT)
        } else if (this.char.isBracketClose()) {
            this.trackChar(CharType.OPERATOR)
            this.storeArgument()
            this.storeTransformer()
            throw new Error('unsupported close bracket')
        } else {
            this.trackChar(CharType.ERROR)
            throw new Error('unsupported char in transformer')
        }
    }

    inStateExpectTransformerArgument() {
        if (!this.char) return
        if (this.char.isSpace()) {
            this.trackChar(CharType.SPACE)
            return
        }
        if (this.char.isDoubleQuote()) {
            this.transformerArgumentType = 'str'
            this._transformerArgStart = this.char.pos
            this.trackChar(CharType.ARGUMENT_STRING)
            this.setState(State.TRANSFORMER_ARGUMENT_DOUBLE_QUOTED)
        } else if (this.char.isSingleQuote()) {
            this.transformerArgumentType = 'str'
            this._transformerArgStart = this.char.pos
            this.trackChar(CharType.ARGUMENT_STRING)
            this.setState(State.TRANSFORMER_ARGUMENT_SINGLE_QUOTED)
        } else if (this.char.isTransformerArgumentValue()) {
            this.extendTransformerArgument()
            this.setState(State.TRANSFORMER_ARGUMENT)
        } else if (this.char.isBracketClose()) {
            this.trackChar(CharType.OPERATOR)
            if (this.transformerArgument) {
                this.storeArgument()
            }
            this.setState(State.TRANSFORMER_COMPLETE)
        }
    }

    inStateTransformerArgument() {
        if (!this.char) return
        if (this.char.isTransformerArgumentDelimiter()) {
            this.trackChar(CharType.OPERATOR)
            this.storeArgument()
            if (this.state !== State.ERROR) this.setState(State.EXPECT_TRANSFORMER_ARGUMENT)
        } else if (this.char.isTransformerArgumentValue()) {
            this.extendTransformerArgument()
        } else if (this.char.isBracketClose()) {
            this.trackChar(CharType.OPERATOR)
            this.storeArgument()
            if (this.state !== State.ERROR) this.setState(State.TRANSFORMER_COMPLETE)
        }
    }

    inStateExpectTransformerArgumentDelimiter() {
        if (!this.char) return
        if (this.char.isTransformerArgumentDelimiter()) {
            this.setState(State.EXPECT_TRANSFORMER_ARGUMENT)
        } else if (this.char.isBracketClose()) {
            this.setState(State.TRANSFORMER_COMPLETE)
        } else {
            this.setErrorState(
                'invalid character. Expected bracket close or transformer argument delimiter',
                COLUMNS_ERR_INVALID_CHAR_IN_ARGS,
            )
        }
    }

    inStateTransformerArgumentDoubleQuoted() {
        if (!this.char) return
        if (this.char.isBackslash()) {
            const nextPos = this.char.pos + 1
            if (nextPos < this.text.length) {
                const nextChar = this.text[nextPos]
                if (nextChar !== DOUBLE_QUOTE) {
                    this.extendTransformerArgument(CharType.ARGUMENT_STRING)
                }
            } else {
                this.extendTransformerArgument(CharType.ARGUMENT_STRING)
            }
        } else if (this.char.isTransformerDoubleQuotedArgumentValue()) {
            this.extendTransformerArgument(CharType.ARGUMENT_STRING)
        } else if (this.char.isDoubleQuote()) {
            const prevPos = this.char.pos - 1
            if (this.text[prevPos] === '\\') {
                this.extendTransformerArgument(CharType.ARGUMENT_STRING)
            } else {
                this.trackChar(CharType.ARGUMENT_STRING)
                this.storeArgument()
                this.setState(State.EXPECT_TRANSFORMER_ARGUMENT_DELIMITER)
            }
        } else {
            throw new Error('unreachable: isTransformerXQuotedArgumentValue() is true for every non-quote char')
        }
    }

    inStateTransformerArgumentSingleQuoted() {
        if (!this.char) return
        if (this.char.isBackslash()) {
            const nextPos = this.char.pos + 1
            if (nextPos < this.text.length) {
                const nextChar = this.text[nextPos]
                if (nextChar !== SINGLE_QUOTE) {
                    this.extendTransformerArgument(CharType.ARGUMENT_STRING)
                }
            } else {
                this.extendTransformerArgument(CharType.ARGUMENT_STRING)
            }
        } else if (this.char.isTransformerSingleQuotedArgumentValue()) {
            this.extendTransformerArgument(CharType.ARGUMENT_STRING)
        } else if (this.char.isSingleQuote()) {
            const prevPos = this.char.pos - 1
            if (this.text[prevPos] === '\\') {
                this.extendTransformerArgument(CharType.ARGUMENT_STRING)
            } else {
                this.trackChar(CharType.ARGUMENT_STRING)
                this.storeArgument()
                this.setState(State.EXPECT_TRANSFORMER_ARGUMENT_DELIMITER)
            }
        } else {
            throw new Error('unreachable: isTransformerXQuotedArgumentValue() is true for every non-quote char')
        }
    }

    inStateTransformerComplete() {
        if (!this.char) return
        if (this.char.isSpace()) {
            this.trackChar(CharType.SPACE)
            this.storeTransformer()
            this.setState(State.EXPECT_ALIAS_OPERATOR)
        } else if (this.char.isColumnsDelimiter()) {
            this.trackChar(CharType.OPERATOR)
            this.storeTransformer()
            this.storeColumn()
            this.setState(State.EXPECT_COLUMN)
        } else if (this.char.isTransformerOperator()) {
            if (!this.capabilities.transformers) {
                this.trackChar(CharType.ERROR)
                this.setErrorState('transformers are not enabled', COLUMNS_ERR_TRANSFORMERS_NOT_ENABLED)
                return
            }
            this.trackChar(CharType.OPERATOR)
            this.storeTransformer()
            this.setState(State.EXPECT_TRANSFORMER)
        } else {
            this.trackChar(CharType.ERROR)
            this.setErrorState('invalid character', COLUMNS_ERR_INVALID_CHAR_AFTER_ARGS)
        }
    }

    inStateExpectAliasOperator() {
        if (!this.char) return
        if (this.char.isSpace()) {
            this.trackChar(CharType.SPACE)
            return
        } else if (this.char.isColumnsDelimiter()) {
            this.trackChar(CharType.OPERATOR)
            this.storeColumn()
            this.setState(State.EXPECT_COLUMN)
        } else if (this.char.isAliasChar()) {
            this.trackChar(CharType.ALIAS_OPERATOR)
            this.extendAliasOperator()
            if (this.aliasOperator.length < 2) {
                return
            }
            if (this.aliasOperator.length === 2) {
                if (this.aliasOperator.toLowerCase() !== VALID_ALIAS_OPERATOR) {
                    this.setErrorState('invalid character', COLUMNS_ERR_INVALID_CHAR_EXPECT_ALIAS_OPERATOR)
                } else {
                    this.setState(State.EXPECT_ALIAS_DELIMITER)
                    this.resetAliasOperator()
                }
            }
        } else {
            this.setErrorState(
                'invalid character, expected alias operator',
                COLUMNS_ERR_INVALID_CHAR_EXPECTED_ALIAS_OPERATOR,
            )
        }
    }

    inStateExpectAlias() {
        if (!this.char) return
        if (this.char.isSpace()) {
            if (this.alias === '') {
                this.trackChar(CharType.SPACE)
                return
            }
            this.extendAlias()
        } else if (this.char.isColumnValue()) {
            this.extendAlias()
        } else if (this.char.isColumnsDelimiter()) {
            this.alias = this.alias.replace(/ +$/, '')
            this.trackChar(CharType.OPERATOR)
            this.setState(State.EXPECT_COLUMN)
            this.storeColumn()
        } else if (this.char.isTransformerOperator()) {
            if (!this.capabilities.renderers) {
                this.trackChar(CharType.ERROR)
                this.setErrorState('renderers are not enabled', COLUMNS_ERR_RENDERERS_NOT_ENABLED)
                return
            }
            if (!this.alias) {
                this.trackChar(CharType.ERROR)
                this.setErrorState('renderers require an alias', COLUMNS_ERR_RENDERER_REQUIRES_ALIAS)
                return
            }
            this.alias = this.alias.replace(/ +$/, '')
            this.trackChar(CharType.RENDERER_PIPE)
            this.setState(State.EXPECT_RENDERER)
        }
    }

    inStateExpectAliasDelimiter() {
        if (!this.char) return
        if (this.char.isAliasDelimiter()) {
            this.trackChar(CharType.SPACE)
            this.setState(State.EXPECT_ALIAS)
        } else {
            this.trackChar(CharType.ERROR)
            this.setErrorState(
                'invalid character, expected alias delimiter',
                COLUMNS_ERR_INVALID_CHAR_EXPECTED_ALIAS_DELIMITER,
            )
        }
    }

    inStateExpectRenderer() {
        if (!this.char) return
        if (this.char.isTransformerValue()) {
            this.extendRenderer()
            this.setState(State.RENDERER)
        } else {
            this.trackChar(CharType.ERROR)
            this.setErrorState('invalid character, expected renderer', COLUMNS_ERR_INVALID_TRANSFORMER_OR_RENDERER)
        }
    }

    inStateRenderer() {
        if (!this.char) return
        if (this.char.isTransformerValue()) {
            this.extendRenderer()
        } else if (this.char.isColumnsDelimiter()) {
            this.trackChar(CharType.OPERATOR)
            this.storeRenderer()
            this.storeColumn()
            this.setState(State.EXPECT_COLUMN)
        } else if (this.char.isTransformerOperator()) {
            this.trackChar(CharType.RENDERER_PIPE)
            this.storeRenderer()
            this.setState(State.EXPECT_RENDERER)
        } else if (this.char.isSpace()) {
            this.trackChar(CharType.SPACE)
            // Do NOT store here — RENDERER_COMPLETE handlers (on ',', '|',
            // or EOF via inStateLastChar) perform the single store. Storing
            // here would create a phantom empty renderer on any subsequent
            // separator.
            this.setState(State.RENDERER_COMPLETE)
        } else if (this.char.isBracketOpen()) {
            this.trackChar(CharType.OPERATOR)
            this.setState(State.EXPECT_RENDERER_ARGUMENT)
        } else {
            this.trackChar(CharType.ERROR)
            this.setErrorState('invalid character in renderer name', COLUMNS_ERR_INVALID_TRANSFORMER_OR_RENDERER)
        }
    }

    inStateRendererComplete() {
        if (!this.char) return
        if (this.char.isSpace()) {
            this.trackChar(CharType.SPACE)
            return
        } else if (this.char.isColumnsDelimiter()) {
            this.trackChar(CharType.OPERATOR)
            this.storeRenderer()
            this.storeColumn()
            this.setState(State.EXPECT_COLUMN)
        } else if (this.char.isTransformerOperator()) {
            this.trackChar(CharType.RENDERER_PIPE)
            this.storeRenderer()
            this.setState(State.EXPECT_RENDERER)
        } else {
            this.trackChar(CharType.ERROR)
            this.setErrorState('invalid character', COLUMNS_ERR_INVALID_CHAR_AFTER_ARGS)
        }
    }

    inStateExpectRendererArgument() {
        if (!this.char) return
        if (this.char.isSpace()) {
            this.trackChar(CharType.SPACE)
            return
        }
        if (this.char.isDoubleQuote()) {
            this.rendererArgumentType = 'str'
            this._rendererArgStart = this.char.pos
            this.trackChar(CharType.ARGUMENT_STRING)
            this.setState(State.RENDERER_ARGUMENT_DOUBLE_QUOTED)
        } else if (this.char.isSingleQuote()) {
            this.rendererArgumentType = 'str'
            this._rendererArgStart = this.char.pos
            this.trackChar(CharType.ARGUMENT_STRING)
            this.setState(State.RENDERER_ARGUMENT_SINGLE_QUOTED)
        } else if (this.char.isTransformerArgumentValue()) {
            this.extendRendererArgument()
            this.setState(State.RENDERER_ARGUMENT)
        } else if (this.char.isBracketClose()) {
            this.trackChar(CharType.OPERATOR)
            if (this.rendererArgument) {
                this.storeRendererArgument()
            }
            this.setState(State.RENDERER_COMPLETE)
        }
    }

    inStateRendererArgument() {
        if (!this.char) return
        if (this.char.isTransformerArgumentDelimiter()) {
            this.trackChar(CharType.OPERATOR)
            this.storeRendererArgument()
            if (this.state !== State.ERROR) this.setState(State.EXPECT_RENDERER_ARGUMENT)
        } else if (this.char.isTransformerArgumentValue()) {
            this.extendRendererArgument()
        } else if (this.char.isBracketClose()) {
            this.trackChar(CharType.OPERATOR)
            this.storeRendererArgument()
            if (this.state !== State.ERROR) this.setState(State.RENDERER_COMPLETE)
        }
    }

    inStateExpectRendererArgumentDelimiter() {
        if (!this.char) return
        if (this.char.isTransformerArgumentDelimiter()) {
            this.trackChar(CharType.OPERATOR)
            this.setState(State.EXPECT_RENDERER_ARGUMENT)
        } else if (this.char.isBracketClose()) {
            this.trackChar(CharType.OPERATOR)
            this.setState(State.RENDERER_COMPLETE)
        } else {
            this.setErrorState(
                'invalid character. Expected bracket close or renderer argument delimiter',
                COLUMNS_ERR_INVALID_CHAR_IN_ARGS,
            )
        }
    }

    inStateRendererArgumentDoubleQuoted() {
        if (!this.char) return
        if (this.char.isBackslash()) {
            const nextPos = this.char.pos + 1
            if (nextPos < this.text.length) {
                const nextChar = this.text[nextPos]
                if (nextChar !== DOUBLE_QUOTE) {
                    this.extendRendererArgument(CharType.ARGUMENT_STRING)
                }
            } else {
                this.extendRendererArgument(CharType.ARGUMENT_STRING)
            }
        } else if (this.char.isTransformerDoubleQuotedArgumentValue()) {
            this.extendRendererArgument(CharType.ARGUMENT_STRING)
        } else if (this.char.isDoubleQuote()) {
            const prevPos = this.char.pos - 1
            if (this.text[prevPos] === '\\') {
                this.extendRendererArgument(CharType.ARGUMENT_STRING)
            } else {
                this.trackChar(CharType.ARGUMENT_STRING)
                this.storeRendererArgument()
                this.setState(State.EXPECT_RENDERER_ARGUMENT_DELIMITER)
            }
        } else {
            throw new Error('unreachable: isTransformerXQuotedArgumentValue() is true for every non-quote char')
        }
    }

    inStateRendererArgumentSingleQuoted() {
        if (!this.char) return
        if (this.char.isBackslash()) {
            const nextPos = this.char.pos + 1
            if (nextPos < this.text.length) {
                const nextChar = this.text[nextPos]
                if (nextChar !== SINGLE_QUOTE) {
                    this.extendRendererArgument(CharType.ARGUMENT_STRING)
                }
            } else {
                this.extendRendererArgument(CharType.ARGUMENT_STRING)
            }
        } else if (this.char.isTransformerSingleQuotedArgumentValue()) {
            this.extendRendererArgument(CharType.ARGUMENT_STRING)
        } else if (this.char.isSingleQuote()) {
            const prevPos = this.char.pos - 1
            if (this.text[prevPos] === '\\') {
                this.extendRendererArgument(CharType.ARGUMENT_STRING)
            } else {
                this.trackChar(CharType.ARGUMENT_STRING)
                this.storeRendererArgument()
                this.setState(State.EXPECT_RENDERER_ARGUMENT_DELIMITER)
            }
        } else {
            throw new Error('unreachable: isTransformerXQuotedArgumentValue() is true for every non-quote char')
        }
    }
}
