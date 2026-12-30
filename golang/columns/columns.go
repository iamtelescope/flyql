package columns

import (
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	flyql "github.com/iamtelescope/flyql/golang/v3"
)

// ParserError represents a parsing error with an error code.
type ParserError struct {
	Message string
	Errno   int
	// Entry is the registry entry corresponding to Errno (zero-value
	// ErrorEntry{} when Errno is not present in columnsParserRegistry).
	// Field is named Entry rather than Error to avoid clashing with the
	// Error() string method on this type.
	Entry ErrorEntry
	// Range is the position of the error in the columns expression, in code
	// points, the same unit as the Range of a query parse error.
	Range flyql.Range
}

func (e *ParserError) Error() string { return e.Message }

// Transformer represents a column transformer (e.g., upper, chars(25)).
type Transformer struct {
	Name string `json:"name"`
	// An argument is a string, an int, a float64, a bool (after BindParams)
	// or a *flyql.Parameter.
	Arguments []any `json:"arguments"`
	// QuotedArguments reports for each argument if it was in quotes. The
	// parser sets it; it is nil when the host built the arguments.
	QuotedArguments []bool `json:"-"`
}

// TransformerRange holds source ranges for a transformer name and its arguments.
type TransformerRange struct {
	NameRange      flyql.Range   `json:"-"`
	ArgumentRanges []flyql.Range `json:"-"`
}

// Renderer represents a post-alias renderer descriptor (e.g., href("/x")).
// Renderers are parsed/validated metadata; they never affect SQL.
type Renderer struct {
	Name string `json:"name"`
	// An argument is a string, an int, a float64, a bool (after BindParams)
	// or a *flyql.Parameter.
	Arguments []any `json:"arguments"`
	// QuotedArguments reports for each argument if it was in quotes. The
	// parser sets it; it is nil when the host built the arguments.
	QuotedArguments []bool `json:"-"`
}

// RendererRange holds source ranges for a renderer name and its arguments.
type RendererRange struct {
	NameRange      flyql.Range   `json:"-"`
	ArgumentRanges []flyql.Range `json:"-"`
}

// ParsedColumn represents a fully parsed column with segments and metadata.
type ParsedColumn struct {
	Name              string             `json:"name"`
	Transformers      []Transformer      `json:"transformers"`
	Alias             *string            `json:"alias"`
	Segments          []string           `json:"segments"`
	IsSegmented       bool               `json:"is_segmented"`
	DisplayName       string             `json:"display_name"`
	Renderers         []Renderer         `json:"renderers,omitempty"`
	NameRange         flyql.Range        `json:"-"`
	TransformerRanges []TransformerRange `json:"-"`
	RendererRanges    []RendererRange    `json:"-"`
	// SegmentRanges is the source range of each segment of the name, quotes
	// included. The parser sets it; it is nil for a column that the host
	// built.
	SegmentRanges []flyql.Range `json:"-"`
}

type state int

const (
	stateExpectColumn state = iota
	stateColumn
	stateExpectAliasOperator
	stateExpectAliasDelimiter
	stateExpectAlias
	stateExpectTransformer
	stateTransformer
	stateTransformerComplete
	stateExpectTransformerArgument
	stateTransformerArgument
	stateTransformerArgumentDoubleQuoted
	stateTransformerArgumentSingleQuoted
	stateExpectTransformerArgumentDelimiter
	stateExpectRenderer
	stateRenderer
	stateRendererComplete
	stateExpectRendererArgument
	stateRendererArgument
	stateRendererArgumentDoubleQuoted
	stateRendererArgumentSingleQuoted
	stateExpectRendererArgumentDelimiter
	stateError
)

var escapeSequences = map[rune]string{
	'b':  "\b",
	'f':  "\f",
	'n':  "\n",
	'r':  "\r",
	't':  "\t",
	'v':  "\v",
	'\\': "\\",
}

type transformerRangeData struct {
	nameRange      flyql.Range
	argumentRanges []flyql.Range
}

type rendererRangeData struct {
	nameRange      flyql.Range
	argumentRanges []flyql.Range
}

type columnData struct {
	name              string
	transformers      []Transformer
	renderers         []Renderer
	alias             string
	nameRange         flyql.Range
	transformerRanges []transformerRangeData
	rendererRanges    []rendererRangeData
}

// Capabilities controls which parser features are enabled.
type Capabilities struct {
	Transformers bool
	Renderers    bool
	// MaxTransformers is the maximum number of transformers of one column.
	// Zero means the default, 100. A negative value disables the limit.
	MaxTransformers int
}

type parser struct {
	capabilities Capabilities
	text         []rune
	state        state
	errorText    string
	errno        int
	charValue    string
	charPos      int
	// charEnd is the source offset after the current char. It is not always
	// charPos + 1: an escape sequence is two source characters.
	charEnd    int
	errorRange flyql.Range
	// columnEnd is the source offset after the column name. The name is kept
	// as source text (quotes and escapes included): the key parser reads it
	// later.
	columnEnd int
	// columnQuote is the quote character of the quoted segment that is open,
	// or 0.
	columnQuote             rune
	column                  strings.Builder
	alias                   strings.Builder
	aliasOperator           string
	transformer             strings.Builder
	transformerArgument     strings.Builder
	transformerArgumentType string
	transformers            []Transformer
	transformerArguments    []any
	renderer                strings.Builder
	rendererArgument        strings.Builder
	rendererArgumentType    string
	renderers               []Renderer
	rendererArguments       []any
	columns                 []columnData
	columnStart             int
	transformerStart        int
	transformerArgStart     int
	transformerQuotedArgs   []bool
	transformerArgRanges    []flyql.Range
	transformerRanges       []transformerRangeData
	extraTransformer        *flyql.Range // the first transformer above the limit
	rendererStart           int
	rendererArgStart        int
	rendererQuotedArgs      []bool
	rendererArgRanges       []flyql.Range
	rendererRanges          []rendererRangeData
}

func newParser(capabilities Capabilities) *parser {
	if capabilities.MaxTransformers == 0 {
		capabilities.MaxTransformers = 100
	}
	return &parser{
		capabilities:            capabilities,
		state:                   stateExpectColumn,
		transformerArgumentType: "auto",
		rendererArgumentType:    "auto",
		transformers:            []Transformer{},
		transformerArguments:    []any{},
		renderers:               []Renderer{},
		rendererArguments:       []any{},
		columnStart:             -1,
		transformerStart:        -1,
		transformerArgStart:     -1,
		transformerArgRanges:    []flyql.Range{},
		transformerRanges:       []transformerRangeData{},
		rendererStart:           -1,
		rendererArgStart:        -1,
		rendererArgRanges:       []flyql.Range{},
		rendererRanges:          []rendererRangeData{},
	}
}

func (p *parser) storeColumn() {
	var nameRange flyql.Range
	if p.columnStart >= 0 {
		nameRange = flyql.Range{Start: p.columnStart, End: p.columnEnd}
	}
	p.columns = append(p.columns, columnData{
		name:              p.column.String(),
		transformers:      p.transformers,
		renderers:         p.renderers,
		alias:             p.alias.String(),
		nameRange:         nameRange,
		transformerRanges: p.transformerRanges,
		rendererRanges:    p.rendererRanges,
	})
	p.resetData()
}

func (p *parser) storeRenderer() {
	p.renderers = append(p.renderers, Renderer{
		Name:            p.renderer.String(),
		Arguments:       p.rendererArguments,
		QuotedArguments: p.rendererQuotedArgs,
	})
	var nameRange flyql.Range
	if p.rendererStart >= 0 {
		nameRange = flyql.Range{Start: p.rendererStart, End: p.rendererStart + utf8.RuneCountInString(p.renderer.String())}
	}
	argRanges := p.rendererArgRanges
	if argRanges == nil {
		argRanges = []flyql.Range{}
	}
	p.rendererRanges = append(p.rendererRanges, rendererRangeData{
		nameRange:      nameRange,
		argumentRanges: argRanges,
	})
	p.resetRendererData()
}

// convertArgument returns the value of an argument and the end of its range.
// For a parameter that is not correct, it sets the error state.
func (p *parser) convertArgument(text string, start int, quoted bool) (value any, end int, ok bool) {
	if quoted {
		return text, p.charPos + 1, true
	}
	if strings.HasPrefix(text, "$") {
		// The name is the source text: the collected text does not have the
		// characters that the parser ignores.
		sourceEnd := len(p.text)
		if p.charValue == "," || p.charValue == ")" {
			sourceEnd = p.charPos
		}
		text = strings.TrimRight(string(p.text[start:sourceEnd]), " \n")
		end = start + utf8.RuneCountInString(text)
		param, message, errno := parseParameter(text)
		if param == nil {
			p.setErrorState(message, errno)
			p.errorRange = flyql.Range{Start: start, End: end}
			return nil, end, false
		}
		return param, end, true
	}
	end = start + utf8.RuneCountInString(text)
	if iv, err := strconv.Atoi(text); err == nil {
		return iv, end, true
	}
	if fv, err := strconv.ParseFloat(text, 64); err == nil {
		return fv, end, true
	}
	return text, end, true
}

func (p *parser) storeRendererArgument() {
	quoted := p.rendererArgumentType == "str"
	value, end, ok := p.convertArgument(p.rendererArgument.String(), p.rendererArgStart, quoted)
	if !ok {
		return
	}
	p.rendererArguments = append(p.rendererArguments, value)
	p.rendererQuotedArgs = append(p.rendererQuotedArgs, quoted)
	if p.rendererArgStart >= 0 {
		p.rendererArgRanges = append(p.rendererArgRanges, flyql.Range{Start: p.rendererArgStart, End: end})
	}
	p.resetRendererArgument()
}

func (p *parser) resetRendererData() {
	p.renderer.Reset()
	p.rendererArguments = []any{}
	p.rendererArgument.Reset()
	p.rendererStart = -1
	p.rendererArgStart = -1
	p.rendererArgRanges = []flyql.Range{}
	p.rendererQuotedArgs = nil
}

func (p *parser) resetRendererArgument() {
	p.rendererArgument.Reset()
	p.rendererArgumentType = "auto"
	p.rendererArgStart = -1
}

func (p *parser) storeTransformer() {
	p.transformers = append(p.transformers, Transformer{
		Name:            p.transformer.String(),
		Arguments:       p.transformerArguments,
		QuotedArguments: p.transformerQuotedArgs,
	})
	var nameRange flyql.Range
	if p.transformerStart >= 0 {
		nameRange = flyql.Range{Start: p.transformerStart, End: p.transformerStart + utf8.RuneCountInString(p.transformer.String())}
	}
	argRanges := p.transformerArgRanges
	if argRanges == nil {
		argRanges = []flyql.Range{}
	}
	p.transformerRanges = append(p.transformerRanges, transformerRangeData{
		nameRange:      nameRange,
		argumentRanges: argRanges,
	})
	if limit := p.capabilities.MaxTransformers; limit > 0 && len(p.transformers) > limit && p.extraTransformer == nil {
		p.extraTransformer = &nameRange
	}
	p.resetTransformerData()
}

func (p *parser) storeArgument() {
	quoted := p.transformerArgumentType == "str"
	value, end, ok := p.convertArgument(p.transformerArgument.String(), p.transformerArgStart, quoted)
	if !ok {
		return
	}
	p.transformerArguments = append(p.transformerArguments, value)
	p.transformerQuotedArgs = append(p.transformerQuotedArgs, quoted)
	if p.transformerArgStart >= 0 {
		p.transformerArgRanges = append(p.transformerArgRanges, flyql.Range{Start: p.transformerArgStart, End: end})
	}
	p.resetTransformerArgument()
}

func (p *parser) resetTransformerData() {
	p.transformer.Reset()
	p.transformerArguments = []any{}
	p.transformerArgument.Reset()
	p.transformerStart = -1
	p.transformerArgStart = -1
	p.transformerArgRanges = []flyql.Range{}
	p.transformerQuotedArgs = nil
}

func (p *parser) resetTransformerArgument() {
	p.transformerArgument.Reset()
	p.transformerArgumentType = "auto"
	p.transformerArgStart = -1
}

func (p *parser) resetData() {
	p.column.Reset()
	p.alias.Reset()
	p.transformer.Reset()
	p.transformers = []Transformer{}
	p.transformerArguments = []any{}
	p.transformerArgument.Reset()
	p.transformerArgumentType = "auto"
	p.aliasOperator = ""
	p.columnStart = -1
	p.columnEnd = -1
	p.columnQuote = 0
	p.transformerStart = -1
	p.transformerArgStart = -1
	p.transformerArgRanges = []flyql.Range{}
	p.transformerQuotedArgs = nil
	p.transformerRanges = []transformerRangeData{}
	p.renderer.Reset()
	p.renderers = []Renderer{}
	p.rendererArguments = []any{}
	p.rendererArgument.Reset()
	p.rendererArgumentType = "auto"
	p.rendererStart = -1
	p.rendererArgStart = -1
	p.rendererArgRanges = []flyql.Range{}
	p.rendererQuotedArgs = nil
	p.rendererRanges = []rendererRangeData{}
}

func (p *parser) setErrorState(errorText string, errno int) {
	p.state = stateError
	p.errorText = errorText
	p.errno = errno
	p.errorText += fmt.Sprintf(" [char %s at pos %d], errno=%d", p.charValue, p.charPos, errno)
	p.errorRange = flyql.Range{Start: p.charPos, End: p.charEnd}
}

func (p *parser) checkTransformerLimit() {
	if p.extraTransformer != nil && p.state != stateError {
		p.setErrorState(fmt.Sprintf("maximum number of transformers exceeded (%d)", p.capabilities.MaxTransformers), columnsErrMaxTransformersExceeded)
		p.errorRange = *p.extraTransformer
	}
}

func (p *parser) newError() *ParserError {
	return &ParserError{Message: p.errorText, Errno: p.errno, Entry: columnsParserRegistry[p.errno], Range: p.errorRange}
}

// extendColumn adds the source text of the current char to the column name.
func (p *parser) extendColumn() {
	if p.columnStart < 0 {
		p.columnStart = p.charPos
	}
	p.column.WriteString(string(p.text[p.charPos:p.charEnd]))
	p.columnEnd = p.charEnd
}

// takeColumnChars adds size source characters to the column name as they are.
func (p *parser) takeColumnChars(start, size int) {
	for pos := start; pos < start+size; pos++ {
		p.charValue = string(p.text[pos])
		p.charPos = pos
		p.charEnd = pos + 1
		p.extendColumn()
	}
}

func (p *parser) openColumnQuote() {
	if p.charValue == "'" || p.charValue == "\"" {
		p.columnQuote = []rune(p.charValue)[0]
	}
}

// trimAlias removes the spaces at the end of the alias.
func (p *parser) trimAlias() {
	trimmed := strings.TrimRight(p.alias.String(), " ")
	if len(trimmed) == p.alias.Len() {
		return
	}
	p.alias.Reset()
	p.alias.WriteString(trimmed)
}

func isColumnValue(ch string) bool {
	if len(ch) == 1 {
		r := rune(ch[0])
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return true
		}
	} else {
		for _, r := range ch {
			if unicode.IsLetter(r) || unicode.IsDigit(r) {
				return true
			}
		}
	}
	switch ch {
	case "_", "-", ".", ":", "/", "'", "\"", "\\", "@":
		return true
	}
	return false
}

// isTransformerValue reports if ch (one code point) can be part of a
// transformer or renderer name: a letter or a digit of any script, or "_".
func isTransformerValue(ch string) bool {
	if ch == "_" {
		return true
	}
	r, size := utf8.DecodeRuneInString(ch)
	return size == len(ch) && size > 0 && (unicode.IsLetter(r) || unicode.IsDigit(r))
}

func isTransformerArgumentValue(ch string) bool {
	return ch != "," && ch != "(" && ch != ")"
}

func isAliasChar(ch string) bool {
	return ch == "A" || ch == "a" || ch == "S" || ch == "s"
}

func (p *parser) parse(input string) error {
	// The parser reads the input one code point at a time. Reading one byte
	// at a time garbles each multi-byte UTF-8 character. All positions and
	// ranges are code point offsets, the same unit as the query parser.
	p.text = []rune(input)
	text := p.text

	i := 0
	line := 0
	linePos := 0

	for i < len(text) {
		if p.state == stateError {
			break
		}

		if p.state == stateColumn && p.columnQuote != 0 {
			// Inside a quoted segment of a column name each character is
			// part of the name. A backslash keeps the next character.
			size := 1
			if text[i] == '\\' && i+1 < len(text) {
				size = 2
			}
			p.takeColumnChars(i, size)
			if size == 1 && text[i] == p.columnQuote {
				p.columnQuote = 0
			}
			i += size
			continue
		}

		if (p.state == stateExpectColumn || p.state == stateColumn) &&
			text[i] == '\\' && i+1 < len(text) && (text[i+1] == '\'' || text[i+1] == '"') {
			// An escaped quote outside quotes does not open a segment.
			p.takeColumnChars(i, 2)
			p.state = stateColumn
			i += 2
			continue
		}

		parsedNewline := false
		ch := string(text[i])
		p.charValue = ch
		p.charPos = i

		if ch == "\\" {
			if i+1 < len(text) {
				nextChar := text[i+1]
				if replacement, ok := escapeSequences[nextChar]; ok {
					parsedNewline = true
					p.charValue = replacement
					p.charPos = i
					i++
				}
			}
		}
		p.charEnd = i + 1

		if p.charValue == "\n" && !parsedNewline {
			line++
			linePos = 0
			i++
			continue
		}
		_ = line

		switch p.state {
		case stateExpectColumn:
			p.inStateExpectColumn()
		case stateColumn:
			p.inStateColumn()
		case stateExpectAlias:
			p.inStateExpectAlias()
		case stateExpectAliasOperator:
			p.inStateExpectAliasOperator()
		case stateExpectAliasDelimiter:
			p.inStateExpectAliasDelimiter()
		case stateExpectTransformer:
			p.inStateExpectTransformer()
		case stateExpectTransformerArgument:
			p.inStateExpectTransformerArgument()
		case stateTransformer:
			p.inStateTransformer()
		case stateTransformerArgument:
			p.inStateTransformerArgument()
		case stateTransformerComplete:
			p.inStateTransformerComplete()
		case stateTransformerArgumentDoubleQuoted:
			p.inStateTransformerArgumentDoubleQuoted()
		case stateTransformerArgumentSingleQuoted:
			p.inStateTransformerArgumentSingleQuoted()
		case stateExpectTransformerArgumentDelimiter:
			p.inStateExpectTransformerArgumentDelimiter()
		case stateExpectRenderer:
			p.inStateExpectRenderer()
		case stateRenderer:
			p.inStateRenderer()
		case stateRendererComplete:
			p.inStateRendererComplete()
		case stateExpectRendererArgument:
			p.inStateExpectRendererArgument()
		case stateRendererArgument:
			p.inStateRendererArgument()
		case stateRendererArgumentDoubleQuoted:
			p.inStateRendererArgumentDoubleQuoted()
		case stateRendererArgumentSingleQuoted:
			p.inStateRendererArgumentSingleQuoted()
		case stateExpectRendererArgumentDelimiter:
			p.inStateExpectRendererArgumentDelimiter()
		default:
			panic(fmt.Sprintf("unreachable: unexpected columns parser state %d", p.state))
		}

		p.checkTransformerLimit()
		i++
		linePos++
	}

	if p.state == stateError {
		return p.newError()
	}

	p.inStateLastChar()
	p.checkTransformerLimit()

	if p.state == stateError {
		return p.newError()
	}

	return nil
}

func (p *parser) inStateLastChar() {
	switch p.state {
	case stateColumn:
		if p.columnQuote != 0 {
			p.setErrorState("unexpected end of quoted column name", columnsErrInvalidColumnName)
		} else {
			p.storeColumn()
		}
	case stateExpectColumn:
		return
	case stateExpectAlias:
		if p.alias.String() != "" {
			p.trimAlias()
			p.storeColumn()
		} else {
			p.setErrorState("unexpected end of alias. Expected alias value", columnsErrUnexpectedEndOfAliasOperator)
		}
	case stateExpectAliasOperator:
		if p.aliasOperator != "" {
			p.setErrorState("unexpected end of alias. Expected alias value", columnsErrUnexpectedEndExpectedAliasValue)
		} else {
			p.storeColumn()
		}
	case stateExpectAliasDelimiter:
		p.setErrorState("unexpected end of alias. Expected alias value", columnsErrUnexpectedEndExpectedAliasValue)
	case stateTransformer:
		if p.transformer.String() != "" {
			p.storeTransformer()
		}
		if p.column.String() != "" {
			p.storeColumn()
		}
	case stateTransformerComplete:
		p.storeTransformer()
		p.storeColumn()
	case stateTransformerArgumentDoubleQuoted, stateTransformerArgumentSingleQuoted:
		p.setErrorState("unexpected end of quoted argument value", columnsErrUnexpectedEndOfQuotedArg)
	case stateExpectTransformerArgumentDelimiter:
		p.setErrorState("unexpected end of arguments list", columnsErrUnexpectedEndOfArgsList)
	case stateExpectTransformerArgument:
		p.setErrorState("expected closing parenthesis", columnsErrExpectedClosingParen)
	case stateTransformerArgument:
		if strings.HasPrefix(p.transformerArgument.String(), "${") {
			if p.storeArgument(); p.state == stateError {
				return
			}
		}
		p.setErrorState("expected closing parenthesis", columnsErrExpectedClosingParen)
	case stateExpectTransformer:
		p.setErrorState("expected transformer after operator", columnsErrInvalidTransformerOrRenderer)
	case stateRenderer:
		if p.renderer.String() != "" {
			p.storeRenderer()
		}
		if p.column.String() != "" {
			p.storeColumn()
		}
	case stateRendererComplete:
		p.storeRenderer()
		p.storeColumn()
	case stateRendererArgumentDoubleQuoted, stateRendererArgumentSingleQuoted:
		p.setErrorState("unexpected end of quoted argument value", columnsErrUnexpectedEndOfQuotedArg)
	case stateExpectRendererArgumentDelimiter:
		p.setErrorState("unexpected end of arguments list", columnsErrUnexpectedEndOfArgsList)
	case stateExpectRendererArgument:
		p.setErrorState("expected closing parenthesis", columnsErrExpectedClosingParen)
	case stateRendererArgument:
		if strings.HasPrefix(p.rendererArgument.String(), "${") {
			if p.storeRendererArgument(); p.state == stateError {
				return
			}
		}
		p.setErrorState("expected closing parenthesis", columnsErrExpectedClosingParen)
	case stateExpectRenderer:
		p.setErrorState("expected renderer after operator", columnsErrInvalidTransformerOrRenderer)
	}
}

func (p *parser) inStateExpectColumn() {
	if p.charValue == " " {
		return
	} else if isColumnValue(p.charValue) {
		p.extendColumn()
		p.openColumnQuote()
		p.state = stateColumn
	} else {
		p.setErrorState("invalid character", columnsErrInvalidCharExpectColumn)
	}
}

func (p *parser) inStateColumn() {
	if p.charValue == " " {
		p.state = stateExpectAliasOperator
	} else if isColumnValue(p.charValue) {
		p.extendColumn()
		p.openColumnQuote()
	} else if p.charValue == "," {
		p.state = stateExpectColumn
		p.storeColumn()
	} else if p.charValue == "|" {
		if !p.capabilities.Transformers {
			p.setErrorState("transformers are not enabled", columnsErrTransformersNotEnabled)
			return
		}
		p.state = stateExpectTransformer
	} else {
		p.setErrorState("invalid character", columnsErrInvalidCharInColumn)
	}
}

func (p *parser) inStateExpectTransformer() {
	if isTransformerValue(p.charValue) {
		if p.transformerStart < 0 {
			p.transformerStart = p.charPos
		}
		p.transformer.WriteString(p.charValue)
		p.state = stateTransformer
	} else {
		p.setErrorState("invalid character, expected transformer", columnsErrInvalidTransformerOrRenderer)
	}
}

func (p *parser) inStateTransformer() {
	if isTransformerValue(p.charValue) {
		if p.transformerStart < 0 {
			p.transformerStart = p.charPos
		}
		p.transformer.WriteString(p.charValue)
	} else if p.charValue == "," {
		p.storeTransformer()
		p.storeColumn()
		p.state = stateExpectColumn
	} else if p.charValue == "|" {
		p.storeTransformer()
		p.state = stateExpectTransformer
	} else if p.charValue == " " {
		p.storeTransformer()
		p.state = stateExpectAliasOperator
	} else if p.charValue == "(" {
		p.state = stateExpectTransformerArgument
	} else if p.charValue == ")" {
		p.storeArgument()
		p.storeTransformer()
		// Python raises ValueError here, but let's match the behavior
		p.setErrorState("unsupported close bracket", columnsErrInvalidCharAfterArgs)
	} else {
		p.setErrorState("unsupported char in transformer", columnsErrInvalidCharAfterArgs)
	}
}

func (p *parser) inStateExpectTransformerArgument() {
	if p.charValue == " " {
		return
	}
	if p.charValue == "\"" {
		p.transformerArgumentType = "str"
		p.transformerArgStart = p.charPos
		p.state = stateTransformerArgumentDoubleQuoted
	} else if p.charValue == "'" {
		p.transformerArgumentType = "str"
		p.transformerArgStart = p.charPos
		p.state = stateTransformerArgumentSingleQuoted
	} else if isTransformerArgumentValue(p.charValue) {
		if p.transformerArgStart < 0 {
			p.transformerArgStart = p.charPos
		}
		p.transformerArgument.WriteString(p.charValue)
		p.state = stateTransformerArgument
	} else if p.charValue == ")" {
		if p.transformerArgument.String() != "" {
			p.storeArgument()
		}
		p.state = stateTransformerComplete
	}
}

func (p *parser) inStateTransformerArgument() {
	if p.charValue == "," {
		p.storeArgument()
		if p.state != stateError {
			p.state = stateExpectTransformerArgument
		}
	} else if isTransformerArgumentValue(p.charValue) {
		if p.transformerArgStart < 0 {
			p.transformerArgStart = p.charPos
		}
		p.transformerArgument.WriteString(p.charValue)
	} else if p.charValue == ")" {
		p.storeArgument()
		if p.state != stateError {
			p.state = stateTransformerComplete
		}
	}
}

func (p *parser) inStateExpectTransformerArgumentDelimiter() {
	if p.charValue == "," {
		p.state = stateExpectTransformerArgument
	} else if p.charValue == ")" {
		p.state = stateTransformerComplete
	} else {
		p.setErrorState("invalid character. Expected bracket close or transformer argument delimiter", columnsErrInvalidCharInArgs)
	}
}

func (p *parser) inStateTransformerArgumentDoubleQuoted() {
	if p.charValue == "\\" {
		nextPos := p.charPos + 1
		if nextPos < len(p.text) {
			nextChar := p.text[nextPos]
			if nextChar != '"' {
				p.transformerArgument.WriteString(p.charValue)
			}
		} else {
			p.transformerArgument.WriteString(p.charValue)
		}
	} else if p.charValue != "\"" {
		p.transformerArgument.WriteString(p.charValue)
	} else if p.charValue == "\"" {
		prevPos := p.charPos - 1
		if prevPos >= 0 && p.text[prevPos] == '\\' {
			p.transformerArgument.WriteString(p.charValue)
		} else {
			p.storeArgument()
			p.state = stateExpectTransformerArgumentDelimiter
		}
	} else {
		panic("unreachable: isTransformerXQuotedArgumentValue is true for every non-quote char")
	}
}

func (p *parser) inStateTransformerArgumentSingleQuoted() {
	if p.charValue == "\\" {
		nextPos := p.charPos + 1
		if nextPos < len(p.text) {
			nextChar := p.text[nextPos]
			if nextChar != '\'' {
				p.transformerArgument.WriteString(p.charValue)
			}
		} else {
			p.transformerArgument.WriteString(p.charValue)
		}
	} else if p.charValue != "'" {
		p.transformerArgument.WriteString(p.charValue)
	} else if p.charValue == "'" {
		prevPos := p.charPos - 1
		if prevPos >= 0 && p.text[prevPos] == '\\' {
			p.transformerArgument.WriteString(p.charValue)
		} else {
			p.storeArgument()
			p.state = stateExpectTransformerArgumentDelimiter
		}
	} else {
		panic("unreachable: isTransformerXQuotedArgumentValue is true for every non-quote char")
	}
}

func (p *parser) inStateTransformerComplete() {
	if p.charValue == " " {
		p.storeTransformer()
		p.state = stateExpectAliasOperator
	} else if p.charValue == "," {
		p.storeTransformer()
		p.storeColumn()
		p.state = stateExpectColumn
	} else if p.charValue == "|" {
		if !p.capabilities.Transformers {
			p.setErrorState("transformers are not enabled", columnsErrTransformersNotEnabled)
			return
		}
		p.storeTransformer()
		p.state = stateExpectTransformer
	} else {
		p.setErrorState("invalid character", columnsErrInvalidCharAfterArgs)
	}
}

func (p *parser) inStateExpectAliasOperator() {
	if p.charValue == " " {
		return
	} else if p.charValue == "," {
		p.storeColumn()
		p.state = stateExpectColumn
	} else if isAliasChar(p.charValue) {
		p.aliasOperator += p.charValue
		if len(p.aliasOperator) < 2 {
			return
		}
		if len(p.aliasOperator) == 2 {
			if strings.ToLower(p.aliasOperator) != "as" {
				p.setErrorState("invalid character", columnsErrInvalidCharExpectAliasOperator)
			} else {
				p.state = stateExpectAliasDelimiter
				p.aliasOperator = ""
			}
		}
	} else {
		p.setErrorState("invalid character, expected alias operator", columnsErrInvalidCharExpectedAliasOperator)
	}
}

func (p *parser) inStateExpectAlias() {
	if p.charValue == " " {
		if p.alias.String() == "" {
			return
		}
		p.alias.WriteString(" ") // alias doesn't need range tracking
	} else if isColumnValue(p.charValue) {
		p.alias.WriteString(p.charValue) // alias doesn't need range tracking
	} else if p.charValue == "," {
		p.trimAlias()
		p.state = stateExpectColumn
		p.storeColumn()
	} else if p.charValue == "|" {
		if !p.capabilities.Renderers {
			p.setErrorState("renderers are not enabled", columnsErrRenderersNotEnabled)
			return
		}
		if p.alias.String() == "" {
			p.setErrorState("renderers require an alias", columnsErrRendererRequiresAlias)
			return
		}
		p.trimAlias()
		p.state = stateExpectRenderer
	}
}

func (p *parser) inStateExpectRenderer() {
	if isTransformerValue(p.charValue) {
		if p.rendererStart < 0 {
			p.rendererStart = p.charPos
		}
		p.renderer.WriteString(p.charValue)
		p.state = stateRenderer
	} else {
		p.setErrorState("invalid character, expected renderer", columnsErrInvalidTransformerOrRenderer)
	}
}

func (p *parser) inStateRenderer() {
	if isTransformerValue(p.charValue) {
		if p.rendererStart < 0 {
			p.rendererStart = p.charPos
		}
		p.renderer.WriteString(p.charValue)
	} else if p.charValue == "," {
		p.storeRenderer()
		p.storeColumn()
		p.state = stateExpectColumn
	} else if p.charValue == "|" {
		p.storeRenderer()
		p.state = stateExpectRenderer
	} else if p.charValue == " " {
		// Do NOT store here — stateRendererComplete handlers (on ',', '|',
		// or EOF via inStateLastChar) perform the single store. Storing here
		// would create a phantom empty renderer on any subsequent separator.
		p.state = stateRendererComplete
	} else if p.charValue == "(" {
		p.state = stateExpectRendererArgument
	} else {
		p.setErrorState("invalid character in renderer name", columnsErrInvalidTransformerOrRenderer)
	}
}

func (p *parser) inStateRendererComplete() {
	if p.charValue == " " {
		return
	} else if p.charValue == "," {
		p.storeRenderer()
		p.storeColumn()
		p.state = stateExpectColumn
	} else if p.charValue == "|" {
		p.storeRenderer()
		p.state = stateExpectRenderer
	} else {
		p.setErrorState("invalid character", columnsErrInvalidCharAfterArgs)
	}
}

func (p *parser) inStateExpectRendererArgument() {
	if p.charValue == " " {
		return
	}
	if p.charValue == "\"" {
		p.rendererArgumentType = "str"
		p.rendererArgStart = p.charPos
		p.state = stateRendererArgumentDoubleQuoted
	} else if p.charValue == "'" {
		p.rendererArgumentType = "str"
		p.rendererArgStart = p.charPos
		p.state = stateRendererArgumentSingleQuoted
	} else if isTransformerArgumentValue(p.charValue) {
		if p.rendererArgStart < 0 {
			p.rendererArgStart = p.charPos
		}
		p.rendererArgument.WriteString(p.charValue)
		p.state = stateRendererArgument
	} else if p.charValue == ")" {
		if p.rendererArgument.String() != "" {
			p.storeRendererArgument()
		}
		p.state = stateRendererComplete
	}
}

func (p *parser) inStateRendererArgument() {
	if p.charValue == "," {
		p.storeRendererArgument()
		if p.state != stateError {
			p.state = stateExpectRendererArgument
		}
	} else if isTransformerArgumentValue(p.charValue) {
		if p.rendererArgStart < 0 {
			p.rendererArgStart = p.charPos
		}
		p.rendererArgument.WriteString(p.charValue)
	} else if p.charValue == ")" {
		p.storeRendererArgument()
		if p.state != stateError {
			p.state = stateRendererComplete
		}
	}
}

func (p *parser) inStateExpectRendererArgumentDelimiter() {
	if p.charValue == "," {
		p.state = stateExpectRendererArgument
	} else if p.charValue == ")" {
		p.state = stateRendererComplete
	} else {
		p.setErrorState("invalid character. Expected bracket close or renderer argument delimiter", columnsErrInvalidCharInArgs)
	}
}

func (p *parser) inStateRendererArgumentDoubleQuoted() {
	if p.charValue == "\\" {
		nextPos := p.charPos + 1
		if nextPos < len(p.text) {
			nextChar := p.text[nextPos]
			if nextChar != '"' {
				p.rendererArgument.WriteString(p.charValue)
			}
		} else {
			p.rendererArgument.WriteString(p.charValue)
		}
	} else if p.charValue != "\"" {
		p.rendererArgument.WriteString(p.charValue)
	} else if p.charValue == "\"" {
		prevPos := p.charPos - 1
		if prevPos >= 0 && p.text[prevPos] == '\\' {
			p.rendererArgument.WriteString(p.charValue)
		} else {
			p.storeRendererArgument()
			p.state = stateExpectRendererArgumentDelimiter
		}
	} else {
		panic("unreachable: isTransformerXQuotedArgumentValue is true for every non-quote char")
	}
}

func (p *parser) inStateRendererArgumentSingleQuoted() {
	if p.charValue == "\\" {
		nextPos := p.charPos + 1
		if nextPos < len(p.text) {
			nextChar := p.text[nextPos]
			if nextChar != '\'' {
				p.rendererArgument.WriteString(p.charValue)
			}
		} else {
			p.rendererArgument.WriteString(p.charValue)
		}
	} else if p.charValue != "'" {
		p.rendererArgument.WriteString(p.charValue)
	} else if p.charValue == "'" {
		prevPos := p.charPos - 1
		if prevPos >= 0 && p.text[prevPos] == '\\' {
			p.rendererArgument.WriteString(p.charValue)
		} else {
			p.storeRendererArgument()
			p.state = stateExpectRendererArgumentDelimiter
		}
	} else {
		panic("unreachable: isTransformerXQuotedArgumentValue is true for every non-quote char")
	}
}

func (p *parser) inStateExpectAliasDelimiter() {
	if p.charValue == " " {
		p.state = stateExpectAlias
	} else {
		p.setErrorState("invalid character, expected alias delimiter", columnsErrInvalidCharExpectedAliasDelimiter)
	}
}

// rangeInName keeps the range of a key parse error inside the column name.
// The key parser reports an error at the end of the name one position after
// it.
func rangeInName(errorRange, nameRange flyql.Range) flyql.Range {
	start := min(max(errorRange.Start, nameRange.Start), nameRange.End-1)
	end := min(max(errorRange.End, start+1), nameRange.End)
	return flyql.Range{Start: start, End: end}
}

// Parse parses a columns expression and returns a slice of ParsedColumn.
func Parse(text string, capabilities Capabilities) ([]ParsedColumn, error) {
	p := newParser(capabilities)
	if err := p.parse(text); err != nil {
		return nil, err
	}

	result := make([]ParsedColumn, 0, len(p.columns))
	for _, col := range p.columns {
		// The base offset makes the segment ranges positions in text.
		key, err := flyql.ParseKey(col.name, col.nameRange.Start)
		if err != nil {
			parseErr := &ParserError{
				Message: err.Error(),
				Errno:   columnsErrInvalidColumnName,
				Entry:   columnsParserRegistry[columnsErrInvalidColumnName],
				Range:   col.nameRange,
			}
			var keyErr *flyql.KeyParseError
			if errors.As(err, &keyErr) {
				parseErr.Range = rangeInName(keyErr.Range, col.nameRange)
			}
			return nil, parseErr
		}

		var alias *string
		displayName := ""
		if col.alias != "" {
			a := col.alias
			alias = &a
			displayName = col.alias
		}

		// Ensure transformers is never nil for JSON serialization
		transformers := col.transformers
		if transformers == nil {
			transformers = []Transformer{}
		}
		// Ensure each transformer's Arguments is never nil
		for i := range transformers {
			if transformers[i].Arguments == nil {
				transformers[i].Arguments = []any{}
			}
		}

		segments := key.Segments
		if segments == nil {
			segments = []string{}
		}

		trRanges := make([]TransformerRange, len(col.transformerRanges))
		for ri, rd := range col.transformerRanges {
			argRanges := rd.argumentRanges
			if argRanges == nil {
				argRanges = []flyql.Range{}
			}
			trRanges[ri] = TransformerRange{
				NameRange:      rd.nameRange,
				ArgumentRanges: argRanges,
			}
		}

		var renderers []Renderer
		if len(col.renderers) > 0 {
			renderers = make([]Renderer, len(col.renderers))
			for i, r := range col.renderers {
				args := r.Arguments
				if args == nil {
					args = []any{}
				}
				renderers[i] = Renderer{Name: r.Name, Arguments: args, QuotedArguments: r.QuotedArguments}
			}
		}
		rRanges := make([]RendererRange, len(col.rendererRanges))
		for ri, rd := range col.rendererRanges {
			argRanges := rd.argumentRanges
			if argRanges == nil {
				argRanges = []flyql.Range{}
			}
			rRanges[ri] = RendererRange{
				NameRange:      rd.nameRange,
				ArgumentRanges: argRanges,
			}
		}

		result = append(result, ParsedColumn{
			Name:              col.name,
			Transformers:      transformers,
			Alias:             alias,
			Segments:          segments,
			IsSegmented:       key.IsSegmented(),
			DisplayName:       displayName,
			Renderers:         renderers,
			NameRange:         col.nameRange,
			TransformerRanges: trRanges,
			RendererRanges:    rRanges,
			SegmentRanges:     key.SegmentRanges,
		})
	}

	return result, nil
}

// ParseToJSON parses a columns expression and returns the result as JSON bytes.
func ParseToJSON(text string, capabilities Capabilities) ([]byte, error) {
	columns, err := Parse(text, capabilities)
	if err != nil {
		return nil, err
	}
	return json.Marshal(columns)
}
