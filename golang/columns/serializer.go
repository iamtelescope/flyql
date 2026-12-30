package columns

import (
	"fmt"
	"math"
	"strconv"
	"strings"
	"unicode"

	flyql "github.com/iamtelescope/flyql/golang/v3"
)

// Serialize returns the text of a columns expression for the given columns.
// It is the inverse of Parse: the result parses back to columns with the same
// name segments, transformers, alias and renderers.
//
// The name of a column is its Name when Name parses to its Segments (or when
// Segments is empty), so the text that the user wrote stays as it is. In all
// other cases the name is built from Segments, and each segment gets quotes
// when it needs them. A string argument is put in quotes. A number argument
// is written as a number, and a *flyql.Parameter as $name.
//
// Serialize returns an error for a column that no columns expression can
// give: no name, a transformer or renderer name with a character that is not
// permitted, an alias with a character that is not permitted, renderers with
// no alias, an argument that is not a string, a finite number or a parameter, a string
// argument that no quoting can express.
func Serialize(cols []ParsedColumn) (string, error) {
	parts := make([]string, len(cols))
	for i, col := range cols {
		text, err := serializeColumn(col)
		if err != nil {
			return "", fmt.Errorf("column %d: %w", i, err)
		}
		parts[i] = text
	}
	return strings.Join(parts, ", "), nil
}

func serializeColumn(col ParsedColumn) (string, error) {
	var b strings.Builder

	name, err := serializeName(col)
	if err != nil {
		return "", err
	}
	b.WriteString(name)

	for _, t := range col.Transformers {
		step, err := serializeStep("transformer", t.Name, t.Arguments)
		if err != nil {
			return "", err
		}
		b.WriteString("|")
		b.WriteString(step)
	}

	alias := ""
	if col.Alias != nil {
		alias = *col.Alias
	}
	if alias != "" {
		if err := checkAlias(alias); err != nil {
			return "", err
		}
		b.WriteString(" as ")
		b.WriteString(escapeText(alias, 0))
	}

	if len(col.Renderers) > 0 && alias == "" {
		return "", fmt.Errorf("renderers require an alias")
	}
	for _, r := range col.Renderers {
		step, err := serializeStep("renderer", r.Name, r.Arguments)
		if err != nil {
			return "", err
		}
		b.WriteString("|")
		b.WriteString(step)
	}
	return b.String(), nil
}

func serializeName(col ParsedColumn) (string, error) {
	if col.Name != "" {
		if len(col.Segments) == 0 {
			return col.Name, nil
		}
		if key, err := flyql.ParseKey(col.Name, 0); err == nil && sameSegments(key.Segments, col.Segments) {
			return col.Name, nil
		}
	}
	if len(col.Segments) == 0 {
		return "", fmt.Errorf("column has no name")
	}
	return flyql.FormatKey(col.Segments), nil
}

func sameSegments(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func checkAlias(alias string) error {
	if strings.HasPrefix(alias, " ") || strings.HasSuffix(alias, " ") {
		return fmt.Errorf("alias %q starts or ends with a space", alias)
	}
	for _, r := range alias {
		ch := string(r)
		if ch != " " && !isColumnValue(ch) {
			return fmt.Errorf("alias %q has the character %q that is not permitted", alias, ch)
		}
	}
	return nil
}

func serializeStep(kind, name string, arguments []any) (string, error) {
	if name == "" {
		return "", fmt.Errorf("%s has no name", kind)
	}
	for _, r := range name {
		if r != '_' && !unicode.IsLetter(r) && !unicode.IsDigit(r) {
			return "", fmt.Errorf("%s name %q has the character %q that is not permitted", kind, name, string(r))
		}
	}
	if len(arguments) == 0 {
		return name, nil
	}
	parts := make([]string, len(arguments))
	for i, arg := range arguments {
		text, err := serializeArgument(arg)
		if err != nil {
			return "", fmt.Errorf("%s %s: argument %d: %w", kind, name, i+1, err)
		}
		parts[i] = text
	}
	return name + "(" + strings.Join(parts, ", ") + ")", nil
}

func serializeArgument(arg any) (string, error) {
	switch v := arg.(type) {
	case string:
		return serializeStringArgument(v)
	case *flyql.Parameter:
		return serializeParameter(v)
	case int:
		return strconv.Itoa(v), nil
	case int8, int16, int32, int64:
		return fmt.Sprintf("%d", v), nil
	case uint, uint8, uint16, uint32, uint64:
		return fmt.Sprintf("%d", v), nil
	case float32:
		return serializeFloatArgument(float64(v))
	case float64:
		return serializeFloatArgument(v)
	}
	return "", fmt.Errorf("value of type %T is not a string or a number", arg)
}

func serializeParameter(param *flyql.Parameter) (string, error) {
	if param == nil {
		return "", fmt.Errorf("parameter is nil")
	}
	text := "$" + param.Name
	if parsed, _, _ := parseParameter(text); parsed == nil || *parsed != *param {
		return "", fmt.Errorf("parameter name %q is not correct", param.Name)
	}
	return text, nil
}

// serializeFloatArgument writes a float so that the parser reads a float
// again: the text of a float with no fraction gets ".0".
func serializeFloatArgument(v float64) (string, error) {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return "", fmt.Errorf("number is not finite")
	}
	text := strconv.FormatFloat(v, 'g', -1, 64)
	if !strings.ContainsAny(text, ".e") {
		text += ".0"
	}
	return text, nil
}

// argumentEscapes are the characters that the parser reads from a backslash
// pair. A newline with no escape is not part of the text for the parser.
var argumentEscapes = map[rune]string{
	'\\': `\\`,
	'\b': `\b`,
	'\f': `\f`,
	'\n': `\n`,
	'\r': `\r`,
	'\t': `\t`,
	'\v': `\v`,
}

// escapeText writes value with the escapes of the parser. quote is the quote
// character of the argument, or 0 for text with no quotes.
func escapeText(value string, quote rune) string {
	var b strings.Builder
	for _, r := range value {
		if escaped, ok := argumentEscapes[r]; ok {
			b.WriteString(escaped)
		} else if quote != 0 && r == quote {
			b.WriteRune('\\')
			b.WriteRune(r)
		} else {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// serializeStringArgument puts a string argument in quotes: single quotes,
// or double quotes for a string that has a single quote. A backslash, the
// quote character and the control characters get a backslash escape. A
// string that ends with a backslash cannot be in quotes, because the parser
// reads the closing quote after a backslash as text; it is written as a bare
// word when that is possible.
func serializeStringArgument(value string) (string, error) {
	if strings.HasSuffix(value, "\\") {
		if isBareArgument(value) {
			return escapeText(value, 0), nil
		}
		return "", fmt.Errorf("string %q ends with a backslash and cannot be written as an argument", value)
	}
	quote := '\''
	if strings.ContainsRune(value, '\'') {
		quote = '"'
	}
	return string(quote) + escapeText(value, quote) + string(quote), nil
}

// isBareArgument reports if the parser reads value, written with no quotes,
// as the same string.
func isBareArgument(value string) bool {
	if value == "" || strings.ContainsAny(value, ",()") {
		return false
	}
	switch value[0] {
	case ' ', '\'', '"', '$':
		return false
	}
	if _, err := strconv.Atoi(value); err == nil {
		return false
	}
	if _, err := strconv.ParseFloat(value, 64); err == nil {
		return false
	}
	return true
}
