package flyql

import (
	"fmt"
	"strconv"
	"strings"
	"unicode/utf8"
)

// Transformer represents a parsed transformer invocation from a key pipeline
// (e.g., upper or format("YYYY")). Carries source ranges so tooling can map
// the AST back to the raw input.
type Transformer struct {
	Name           string  `json:"name"`
	Arguments      []any   `json:"arguments"`
	Range          Range   `json:"-"`
	NameRange      Range   `json:"-"`
	ArgumentRanges []Range `json:"-"`
	// QuotedArguments says which arguments are strings in quotes. The parser
	// sets it; it is nil for a transformer that the host built.
	QuotedArguments []bool `json:"-"`
}

type Key struct {
	Segments       []string
	QuotedSegments []bool
	Raw            string
	Transformers   []Transformer
	Range          Range
	SegmentRanges  []Range
}

func (k Key) IsSegmented() bool {
	return len(k.Segments) > 1
}

// runeOffsets maps a byte offset in a string to a code point offset. The key
// parser reads bytes, but all ranges are code point offsets, the same unit as
// the query parser. The table is nil for an ASCII string, where the two units
// are the same.
type runeOffsets struct {
	table []int
}

func newRuneOffsets(s string) runeOffsets {
	ascii := true
	for i := 0; i < len(s); i++ {
		if s[i] >= utf8.RuneSelf {
			ascii = false
			break
		}
	}
	if ascii {
		return runeOffsets{}
	}
	table := make([]int, len(s)+1)
	count := 0
	for i := 0; i < len(s); {
		_, size := utf8.DecodeRuneInString(s[i:])
		for j := 0; j < size; j++ {
			table[i+j] = count
		}
		i += size
		count++
	}
	table[len(s)] = count
	return runeOffsets{table: table}
}

// at returns the code point offset for the byte offset pos. A position after
// the end of the string (used by some error ranges) keeps its distance from
// the end.
func (o runeOffsets) at(pos int) int {
	if o.table == nil || pos < 0 {
		return pos
	}
	last := len(o.table) - 1
	if pos > last {
		return o.table[last] + pos - last
	}
	return o.table[pos]
}

type keyParser struct {
	input                    string
	pos                      int
	baseOffset               int
	offsets                  runeOffsets
	segments                 []string
	quotedSegments           []bool
	segmentRanges            []Range
	currentSegment           strings.Builder
	currentSegmentQuoted     bool
	currentSegmentHasContent bool
	currentSegmentStart      int
}

func (p *keyParser) peek(offset int) (byte, bool) {
	pos := p.pos + offset
	if pos < len(p.input) {
		return p.input[pos], true
	}
	return 0, false
}

func (p *keyParser) advance() (byte, bool) {
	ch, ok := p.peek(0)
	p.pos++
	return ch, ok
}

func (p *keyParser) parseEscapeSequence() (string, error) {
	p.advance()
	ch, ok := p.peek(0)

	if !ok {
		return "", &KeyParseError{
			Message: "Incomplete escape sequence",
			Range:   Range{Start: p.baseOffset + p.offsets.at(p.pos), End: p.baseOffset + p.offsets.at(p.pos) + 1},
		}
	}

	p.advance()
	switch ch {
	case '\'':
		return "'", nil
	case '"':
		return "\"", nil
	case '\\':
		return "\\", nil
	case 'n':
		return "\n", nil
	case 't':
		return "\t", nil
	case '.':
		return ".", nil
	default:
		// ch is one byte of the UTF-8 input. Keep the byte as it is: string(ch)
		// makes the code point U+00xx, which garbles a non-ASCII character.
		return string([]byte{ch}), nil
	}
}

func (p *keyParser) parseQuotedSegment(quoteChar byte) error {
	if !p.currentSegmentHasContent && p.currentSegmentStart == -1 {
		p.currentSegmentStart = p.pos
	}
	p.advance()

	for {
		ch, ok := p.peek(0)
		if !ok {
			return &KeyParseError{
				Message: "Unterminated quoted segment",
				Range:   Range{Start: p.baseOffset + p.offsets.at(p.pos), End: p.baseOffset + p.offsets.at(p.pos)},
			}
		}

		if ch == '\\' {
			escaped, err := p.parseEscapeSequence()
			if err != nil {
				return err
			}
			p.currentSegment.WriteString(escaped)
		} else if ch == quoteChar {
			p.advance()
			return nil
		} else {
			p.advance()
			p.currentSegment.WriteByte(ch)
		}
	}
}

func (p *keyParser) parseNormalSegment() error {
	for {
		ch, ok := p.peek(0)
		if !ok {
			return nil
		}

		switch ch {
		case '.':
			return nil
		case '\'':
			isFirst := !p.currentSegmentHasContent
			if err := p.parseQuotedSegment('\''); err != nil {
				return err
			}
			if isFirst {
				p.currentSegmentQuoted = true
			}
			p.currentSegmentHasContent = true
		case '"':
			isFirst := !p.currentSegmentHasContent
			if err := p.parseQuotedSegment('"'); err != nil {
				return err
			}
			if isFirst {
				p.currentSegmentQuoted = true
			}
			p.currentSegmentHasContent = true
		case '\\':
			if p.currentSegmentStart == -1 {
				p.currentSegmentStart = p.pos
			}
			escaped, err := p.parseEscapeSequence()
			if err != nil {
				return err
			}
			p.currentSegment.WriteString(escaped)
			p.currentSegmentHasContent = true
		default:
			if p.currentSegmentStart == -1 {
				p.currentSegmentStart = p.pos
			}
			p.advance()
			p.currentSegment.WriteByte(ch)
			p.currentSegmentHasContent = true
		}
	}
}

func (p *keyParser) parse(keyString string, baseOffset int) (Key, error) {
	p.input = keyString
	p.pos = 0
	p.baseOffset = baseOffset
	p.offsets = newRuneOffsets(keyString)
	p.segments = nil
	p.quotedSegments = nil
	p.segmentRanges = nil
	p.currentSegment.Reset()
	p.currentSegmentQuoted = false
	p.currentSegmentHasContent = false
	p.currentSegmentStart = -1

	keyRange := Range{Start: baseOffset, End: baseOffset + utf8.RuneCountInString(keyString)}

	if len(p.input) == 0 {
		return Key{
			Segments:       []string{},
			QuotedSegments: []bool{},
			Raw:            keyString,
			Range:          keyRange,
			SegmentRanges:  []Range{},
		}, nil
	}

	for p.pos < len(p.input) {
		segStartBefore := p.pos
		if err := p.parseNormalSegment(); err != nil {
			return Key{}, err
		}
		segEnd := p.pos

		var segStart int
		if p.currentSegmentStart == -1 {
			segStart = p.baseOffset + p.offsets.at(segStartBefore)
		} else {
			segStart = p.baseOffset + p.offsets.at(p.currentSegmentStart)
		}

		p.segments = append(p.segments, p.currentSegment.String())
		p.quotedSegments = append(p.quotedSegments, p.currentSegmentQuoted)
		p.segmentRanges = append(p.segmentRanges, Range{Start: segStart, End: p.baseOffset + p.offsets.at(segEnd)})
		p.currentSegment.Reset()
		p.currentSegmentQuoted = false
		p.currentSegmentHasContent = false
		p.currentSegmentStart = -1

		ch, ok := p.peek(0)
		if ok && ch == '.' {
			p.advance()
			if p.pos >= len(p.input) {
				p.segments = append(p.segments, "")
				p.quotedSegments = append(p.quotedSegments, false)
				p.segmentRanges = append(p.segmentRanges, Range{Start: p.baseOffset + p.offsets.at(p.pos), End: p.baseOffset + p.offsets.at(p.pos)})
			}
		}
	}

	return Key{
		Segments:       p.segments,
		QuotedSegments: p.quotedSegments,
		Raw:            keyString,
		Range:          keyRange,
		SegmentRanges:  p.segmentRanges,
	}, nil
}

// parseParameterArgument parses $name or ${name} at the byte offset start. It
// returns the parameter and the byte offset after it.
func parseParameterArgument(argsStr string, start int, baseOffset int, offsets runeOffsets) (*Parameter, int, error) {
	fail := func(message string, code, first, last int) (*Parameter, int, error) {
		return nil, 0, &KeyParseError{
			Message: message,
			Range:   Range{Start: baseOffset + first, End: baseOffset + last},
			Code:    code,
		}
	}
	size := len(argsStr)
	first := offsets.at(start)
	i := start + 1
	braced := i < size && argsStr[i] == '{'
	if braced {
		i++
	}
	nameStart := i
	for i < size && isParameterNameChar(rune(argsStr[i])) {
		i++
	}
	name := argsStr[nameStart:i]
	closed := !braced
	if braced {
		if i >= size {
			return fail("unclosed parameter brace", errUnclosedParameterBrace, first, offsets.at(i))
		}
		if argsStr[i] == '}' {
			closed = true
			i++
		}
	}
	if !closed || i < size && argsStr[i] != ',' && argsStr[i] != ' ' {
		return fail("invalid character in parameter name", errInvalidCharInParameterName, offsets.at(i), offsets.at(i)+1)
	}
	param, message, code := newParameter(name)
	if param == nil {
		return fail(message, code, first, offsets.at(i))
	}
	return param, i, nil
}

func parseTransformerArguments(argsStr string, baseOffset int) ([]any, []Range, []bool, error) {
	args := []any{}
	ranges := []Range{}
	quoted := []bool{}
	offsets := newRuneOffsets(argsStr)
	i := 0
	for i < len(argsStr) {
		for i < len(argsStr) && argsStr[i] == ' ' {
			i++
		}
		if i >= len(argsStr) {
			break
		}
		argStart := i
		quoted = append(quoted, argsStr[i] == '"' || argsStr[i] == '\'')
		if argsStr[i] == '"' || argsStr[i] == '\'' {
			quote := argsStr[i]
			i++
			var val strings.Builder
			for i < len(argsStr) && argsStr[i] != quote {
				if argsStr[i] == '\\' && i+1 < len(argsStr) {
					i++
					switch argsStr[i] {
					case 't':
						val.WriteByte('\t')
					case 'n':
						val.WriteByte('\n')
					default:
						val.WriteByte(argsStr[i])
					}
				} else {
					val.WriteByte(argsStr[i])
				}
				i++
			}
			if i < len(argsStr) {
				i++
			} else {
				return nil, nil, nil, fmt.Errorf("unclosed string in transformer arguments")
			}
			argEnd := i
			args = append(args, val.String())
			ranges = append(ranges, Range{Start: baseOffset + offsets.at(argStart), End: baseOffset + offsets.at(argEnd)})
		} else if argsStr[i] == '$' {
			param, next, err := parseParameterArgument(argsStr, i, baseOffset, offsets)
			if err != nil {
				return nil, nil, nil, err
			}
			i = next
			args = append(args, param)
			ranges = append(ranges, Range{Start: baseOffset + offsets.at(argStart), End: baseOffset + offsets.at(i)})
		} else {
			var valBuf strings.Builder
			for i < len(argsStr) && argsStr[i] != ',' && argsStr[i] != ' ' {
				valBuf.WriteByte(argsStr[i])
				i++
			}
			val := valBuf.String()
			argEnd := i
			if n, err := strconv.Atoi(val); err == nil {
				args = append(args, n)
			} else if f, err := strconv.ParseFloat(val, 64); err == nil {
				args = append(args, f)
			} else {
				args = append(args, val)
			}
			ranges = append(ranges, Range{Start: baseOffset + offsets.at(argStart), End: baseOffset + offsets.at(argEnd)})
		}
		for i < len(argsStr) && (argsStr[i] == ' ' || argsStr[i] == ',') {
			i++
		}
	}
	return args, ranges, quoted, nil
}

func parseTransformerSpec(spec string, baseOffset int) (Transformer, error) {
	parenIdx := strings.Index(spec, "(")
	specLen := utf8.RuneCountInString(spec)
	if parenIdx == -1 {
		return Transformer{
			Name:           spec,
			Arguments:      []any{},
			Range:          Range{Start: baseOffset, End: baseOffset + specLen},
			NameRange:      Range{Start: baseOffset, End: baseOffset + specLen},
			ArgumentRanges: []Range{},
		}, nil
	}
	name := spec[:parenIdx]
	nameLen := utf8.RuneCountInString(name)
	closeIdx := strings.LastIndex(spec, ")")
	if closeIdx == -1 {
		partialArgsStr := spec[parenIdx+1:]
		if len(partialArgsStr) > 0 {
			argValues, argRanges, quoted, err := parseTransformerArguments(partialArgsStr, baseOffset+nameLen+1)
			if err != nil {
				return Transformer{}, err
			}
			return Transformer{
				Name:            name,
				Arguments:       argValues,
				Range:           Range{Start: baseOffset, End: baseOffset + specLen},
				NameRange:       Range{Start: baseOffset, End: baseOffset + nameLen},
				ArgumentRanges:  argRanges,
				QuotedArguments: quoted,
			}, nil
		}
		return Transformer{
			Name:           name,
			Arguments:      []any{},
			Range:          Range{Start: baseOffset, End: baseOffset + specLen},
			NameRange:      Range{Start: baseOffset, End: baseOffset + nameLen},
			ArgumentRanges: []Range{},
		}, nil
	}
	argsStr := spec[parenIdx+1 : closeIdx]
	argValues, argRanges, quoted, err := parseTransformerArguments(argsStr, baseOffset+nameLen+1)
	if err != nil {
		return Transformer{}, err
	}
	return Transformer{
		Name:            name,
		Arguments:       argValues,
		Range:           Range{Start: baseOffset, End: baseOffset + specLen},
		NameRange:       Range{Start: baseOffset, End: baseOffset + nameLen},
		ArgumentRanges:  argRanges,
		QuotedArguments: quoted,
	}, nil
}

// splitPipeline splits a key at each "|" that is not in quotes and not
// escaped. All the delimiters are ASCII, thus it is safe to read bytes.
func splitPipeline(keyString string) []string {
	if !strings.Contains(keyString, "|") {
		return []string{keyString}
	}
	var parts []string
	start := 0
	var quote byte
	for i := 0; i < len(keyString); i++ {
		ch := keyString[i]
		switch {
		case ch == '\\':
			i++
		case quote != 0:
			if ch == quote {
				quote = 0
			}
		case ch == '\'' || ch == '"':
			quote = ch
		case ch == '|':
			parts = append(parts, keyString[start:i])
			start = i + 1
		}
	}
	if start > len(keyString) {
		start = len(keyString)
	}
	return append(parts, keyString[start:])
}

var reservedSegments = map[string]struct{}{
	"and": {}, "or": {}, "not": {}, "in": {}, "has": {}, "like": {}, "ilike": {},
}

func isUnquotedSegmentByte(ch byte) bool {
	switch {
	case ch >= 'a' && ch <= 'z', ch >= 'A' && ch <= 'Z', ch >= '0' && ch <= '9':
		return true
	case ch == '_', ch == '-', ch == '/', ch == ':', ch == '@':
		return true
	}
	return false
}

// FormatKeySegment returns one key segment as FlyQL text, in quotes when it
// needs them.
//
// A segment stays as it is when it has only ASCII letters, digits and
// "_ - / : @", and it is not a reserved word. Each other segment is put in
// single quotes with backslash, single quote, newline and tab escaped. The
// result is the same in each FlyQL implementation.
func FormatKeySegment(segment string) string {
	plain := segment != ""
	for i := 0; plain && i < len(segment); i++ {
		plain = isUnquotedSegmentByte(segment[i])
	}
	if plain {
		if _, reserved := reservedSegments[strings.ToLower(segment)]; !reserved {
			return segment
		}
	}
	var b strings.Builder
	b.Grow(len(segment) + 2)
	b.WriteByte('\'')
	for i := 0; i < len(segment); i++ {
		switch ch := segment[i]; ch {
		case '\\':
			b.WriteString(`\\`)
		case '\'':
			b.WriteString(`\'`)
		case '\n':
			b.WriteString(`\n`)
		case '\t':
			b.WriteString(`\t`)
		default:
			b.WriteByte(ch)
		}
	}
	b.WriteByte('\'')
	return b.String()
}

// FormatKey builds a key from its segments. It is the inverse of key
// parsing: the result parses back to the same segments in a filter and in a
// columns expression.
func FormatKey(segments []string) string {
	parts := make([]string, len(segments))
	for i, segment := range segments {
		parts[i] = FormatKeySegment(segment)
	}
	return strings.Join(parts, ".")
}

func ParseKey(keyString string, baseOffset int) (Key, error) {
	parts := splitPipeline(keyString)
	baseKeyString := parts[0]
	transformerSpecs := parts[1:]

	parser := &keyParser{}
	key, err := parser.parse(baseKeyString, baseOffset)
	if err != nil {
		return key, err
	}

	if len(transformerSpecs) > 0 {
		key.Transformers = make([]Transformer, len(transformerSpecs))
		runningOffset := baseOffset + utf8.RuneCountInString(baseKeyString) + 1
		for i, spec := range transformerSpecs {
			parsed, err := parseTransformerSpec(spec, runningOffset)
			if err != nil {
				return Key{}, err
			}
			if parsed.Name == "" {
				return Key{}, &KeyParseError{
					Message: "empty transformer name in key",
					Range:   Range{Start: runningOffset, End: runningOffset + utf8.RuneCountInString(spec)},
				}
			}
			key.Transformers[i] = parsed
			runningOffset += utf8.RuneCountInString(spec) + 1
		}
		key.Raw = keyString
		key.Range = Range{Start: baseOffset, End: baseOffset + utf8.RuneCountInString(keyString)}
	}

	return key, nil
}
