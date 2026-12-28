package transformers

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"

	"github.com/iamtelescope/flyql/golang/v2/flyqltype"
)

// Upper transforms a string value to uppercase.
type Upper struct{}

func (Upper) Name() string               { return "upper" }
func (Upper) Description() string        { return "Convert the string to uppercase." }
func (Upper) InputType() flyqltype.Type  { return flyqltype.String }
func (Upper) OutputType() flyqltype.Type { return flyqltype.String }
func (Upper) ArgSchema() []ArgSpec       { return []ArgSpec{} }
func (Upper) Apply(value interface{}, args []any) interface{} {
	return strings.ToUpper(fmt.Sprintf("%v", value))
}

func (Upper) SQL(dialect, columnRef string, args []any) string {
	if dialect == "clickhouse" {
		return "upper(" + columnRef + ")"
	}
	return "UPPER(" + columnRef + ")"
}

// Lower transforms a string value to lowercase.
type Lower struct{}

func (Lower) Name() string               { return "lower" }
func (Lower) Description() string        { return "Convert the string to lowercase." }
func (Lower) InputType() flyqltype.Type  { return flyqltype.String }
func (Lower) OutputType() flyqltype.Type { return flyqltype.String }
func (Lower) ArgSchema() []ArgSpec       { return []ArgSpec{} }
func (Lower) Apply(value interface{}, args []any) interface{} {
	return strings.ToLower(fmt.Sprintf("%v", value))
}

func (Lower) SQL(dialect, columnRef string, args []any) string {
	if dialect == "clickhouse" {
		return "lower(" + columnRef + ")"
	}
	return "LOWER(" + columnRef + ")"
}

// Len transforms a string value to its length.
type Len struct{}

func (Len) Name() string                                    { return "len" }
func (Len) Description() string                             { return "Return the length of the string." }
func (Len) InputType() flyqltype.Type                       { return flyqltype.String }
func (Len) OutputType() flyqltype.Type                      { return flyqltype.Int }
func (Len) ArgSchema() []ArgSpec                            { return []ArgSpec{} }
func (Len) Apply(value interface{}, args []any) interface{} { return len(fmt.Sprintf("%v", value)) }

func (Len) SQL(dialect, columnRef string, args []any) string {
	if dialect == "clickhouse" {
		return "length(" + columnRef + ")"
	}
	return "LENGTH(" + columnRef + ")"
}

// Split splits a string by delimiter and returns an array.
type Split struct{}

func (Split) Name() string               { return "split" }
func (Split) Description() string        { return "Split the string into an array by a delimiter." }
func (Split) InputType() flyqltype.Type  { return flyqltype.String }
func (Split) OutputType() flyqltype.Type { return flyqltype.Array }
func (Split) ArgSchema() []ArgSpec {
	return []ArgSpec{{Type: flyqltype.String, Required: false}}
}

func (Split) SQL(dialect, columnRef string, args []any) string {
	delimiter := ","
	if len(args) > 0 {
		delimiter = fmt.Sprintf("%v", args[0])
	}
	escaped := SQLStringLiteral(dialect, delimiter)
	if dialect == "clickhouse" {
		if len(delimiter) == 1 {
			return fmt.Sprintf("splitByChar(%s, %s)", escaped, columnRef)
		}
		return fmt.Sprintf("splitByString(%s, %s)", escaped, columnRef)
	}
	if dialect == "starrocks" {
		return fmt.Sprintf("SPLIT(%s, %s)", columnRef, escaped)
	}
	return fmt.Sprintf("STRING_TO_ARRAY(%s, %s)", columnRef, escaped)
}

func (Split) Apply(value interface{}, args []any) interface{} {
	delimiter := ","
	if len(args) > 0 {
		delimiter = fmt.Sprintf("%v", args[0])
	}
	parts := strings.Split(fmt.Sprintf("%v", value), delimiter)
	result := make([]any, len(parts))
	for i, p := range parts {
		result[i] = p
	}
	return result
}

// The text of an integer and of a decimal number, for the casts. The same
// rules in the three languages and in the SQL of PostgreSQL and StarRocks.
var (
	castIntRE   = regexp.MustCompile(`^[+-]?[0-9]+$`)
	castFloatRE = regexp.MustCompile(`^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$`)
)

// The same patterns as SQL text. They have no backslash, so a database that
// reads backslash escapes in a string literal gets the same pattern. The
// PostgreSQL pattern for a float has an exponent of 4 digits at most: the
// guard casts the text to numeric, and a larger exponent stops that cast.
const (
	castIntPattern     = `^[+-]?[0-9]+$`
	castFloatPattern   = `^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$`
	castFloatPatternPG = `^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]{1,4})?$`
)

// CastToInt converts a value to an int64 with the rules of the int
// transformer. It returns nil for a value that is not an integer in the
// range of int64: text that is not only an optional sign and digits, a
// number with a fraction, a boolean.
func CastToInt(value any) any {
	switch v := value.(type) {
	case int:
		return int64(v)
	case int8:
		return int64(v)
	case int16:
		return int64(v)
	case int32:
		return int64(v)
	case int64:
		return v
	case uint:
		if uint64(v) > math.MaxInt64 {
			return nil
		}
		return int64(v)
	case uint8:
		return int64(v)
	case uint16:
		return int64(v)
	case uint32:
		return int64(v)
	case uint64:
		if v > math.MaxInt64 {
			return nil
		}
		return int64(v)
	case float32:
		return castFloatToInt(float64(v))
	case float64:
		return castFloatToInt(v)
	case json.Number:
		return CastToInt(v.String())
	case string:
		if !castIntRE.MatchString(v) {
			return nil
		}
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil {
			return nil
		}
		return n
	}
	return nil
}

func castFloatToInt(v float64) any {
	// 2^63 is the first float64 above the range of int64.
	if v != math.Trunc(v) || v < -9223372036854775808.0 || v >= 9223372036854775808.0 {
		return nil
	}
	return int64(v)
}

// CastToFloat converts a value to a float64 with the rules of the float
// transformer. It returns nil for a value that is not a finite number.
func CastToFloat(value any) any {
	var f float64
	switch v := value.(type) {
	case int:
		f = float64(v)
	case int8:
		f = float64(v)
	case int16:
		f = float64(v)
	case int32:
		f = float64(v)
	case int64:
		f = float64(v)
	case uint:
		f = float64(v)
	case uint8:
		f = float64(v)
	case uint16:
		f = float64(v)
	case uint32:
		f = float64(v)
	case uint64:
		f = float64(v)
	case float32:
		f = float64(v)
	case float64:
		f = v
	case json.Number:
		return CastToFloat(v.String())
	case string:
		if !castFloatRE.MatchString(v) {
			return nil
		}
		// A range error gives ±Inf or the nearest value; the check below
		// removes the infinity.
		f, _ = strconv.ParseFloat(v, 64)
	default:
		return nil
	}
	if math.IsNaN(f) || math.IsInf(f, 0) {
		return nil
	}
	return f
}

func castIntSQL(dialect, columnRef string) string {
	switch dialect {
	case "clickhouse":
		return fmt.Sprintf("accurateCastOrNull(%s, 'Int64')", columnRef)
	case "starrocks":
		text := fmt.Sprintf("CAST(%s AS VARCHAR)", columnRef)
		return fmt.Sprintf("(CASE WHEN regexp(%s, '%s') THEN CAST(%s AS BIGINT) END)", text, castIntPattern, text)
	}
	text := fmt.Sprintf("(%s)::text", columnRef)
	return fmt.Sprintf(
		"(CASE WHEN %s ~ '%s' THEN CASE WHEN %s::numeric BETWEEN -9223372036854775808 AND 9223372036854775807 THEN %s::bigint END END)",
		text, castIntPattern, text, text)
}

func castFloatSQL(dialect, columnRef string) string {
	switch dialect {
	case "clickhouse":
		cast := fmt.Sprintf("accurateCastOrNull(%s, 'Float64')", columnRef)
		return fmt.Sprintf("if(isFinite(%s), %s, NULL)", cast, cast)
	case "starrocks":
		text := fmt.Sprintf("CAST(%s AS VARCHAR)", columnRef)
		return fmt.Sprintf(
			"(CASE WHEN regexp(%s, '%s') AND abs(CAST(%s AS DOUBLE)) <= 1.7976931348623157E308 THEN CAST(%s AS DOUBLE) END)",
			text, castFloatPattern, text, text)
	}
	text := fmt.Sprintf("(%s)::text", columnRef)
	return fmt.Sprintf(
		"(CASE WHEN %s ~ '%s' THEN CASE WHEN abs(%s::numeric) < 1e-307 THEN 0::double precision WHEN abs(%s::numeric) <= 1.7976931348623157e308 THEN %s::double precision END END)",
		text, castFloatPatternPG, text, text, text)
}

// Int casts a value to an integer. A value that is not an integer gives
// null: text with a fraction, text that is not a number, a number out of the
// range of a 64-bit integer.
type Int struct{}

func (Int) Name() string { return "int" }
func (Int) Description() string {
	return "Convert the value to an integer. A value that is not an integer gives null."
}
func (Int) InputType() flyqltype.Type                        { return flyqltype.Any }
func (Int) OutputType() flyqltype.Type                       { return flyqltype.Int }
func (Int) ArgSchema() []ArgSpec                             { return []ArgSpec{} }
func (Int) Apply(value interface{}, args []any) interface{}  { return CastToInt(value) }
func (Int) SQL(dialect, columnRef string, args []any) string { return castIntSQL(dialect, columnRef) }

// ToInt is the transformer int with the name toint.
type ToInt struct{ Int }

func (ToInt) Name() string        { return "toint" }
func (ToInt) Description() string { return "The same as `int`." }

// Float casts a value to a float. A value that is not a finite number gives
// null.
type Float struct{}

func (Float) Name() string { return "float" }
func (Float) Description() string {
	return "Convert the value to a float. A value that is not a number gives null."
}
func (Float) InputType() flyqltype.Type                       { return flyqltype.Any }
func (Float) OutputType() flyqltype.Type                      { return flyqltype.Float }
func (Float) ArgSchema() []ArgSpec                            { return []ArgSpec{} }
func (Float) Apply(value interface{}, args []any) interface{} { return CastToFloat(value) }
func (Float) SQL(dialect, columnRef string, args []any) string {
	return castFloatSQL(dialect, columnRef)
}

// ToFloat is the transformer float with the name tofloat.
type ToFloat struct{ Float }

func (ToFloat) Name() string        { return "tofloat" }
func (ToFloat) Description() string { return "The same as `float`." }

// Compile-time interface-satisfaction checks for all builtins. Future
// additions to the Transformer interface surface here at build time rather
// than at registry-lookup time.
var (
	_ Transformer = Upper{}
	_ Transformer = Lower{}
	_ Transformer = Len{}
	_ Transformer = Split{}
	_ Transformer = Int{}
	_ Transformer = ToInt{}
	_ Transformer = Float{}
	_ Transformer = ToFloat{}
)
