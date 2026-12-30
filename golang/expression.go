package flyql

import (
	"fmt"
	"regexp"
	"strconv"

	"github.com/iamtelescope/flyql/golang/v3/literal"
)

type Duration struct {
	Value int64
	Unit  string
}

// MaxDurationValue is the largest number of one duration unit. A larger
// number overflows the interval types of the databases and the week
// conversion of the generators.
const MaxDurationValue int64 = 999_999_999

// MaxDurationSeconds is the longest duration, in seconds (approximately 31
// years). It applies to one duration and to the total of the durations of
// one ago() call. With this limit, "now minus the duration" is in the date
// range of ClickHouse, PostgreSQL and StarRocks.
const MaxDurationSeconds int64 = 999_999_999

var durationUnitSeconds = map[string]int64{
	"s": 1,
	"m": 60,
	"h": 3_600,
	"d": 86_400,
	"w": 604_800,
}

func durationTooLargeMessage(text string) string {
	return fmt.Sprintf("duration %s is too large — the limit is %d seconds in total", text, MaxDurationSeconds)
}

// durationSeconds validates d and returns its length in seconds (not
// negative).
func durationSeconds(d Duration) (int64, error) {
	if d.Value > MaxDurationValue || d.Value < -MaxDurationValue {
		return 0, fmt.Errorf("invalid duration value: %d", d.Value)
	}
	unitSeconds, ok := durationUnitSeconds[d.Unit]
	if !ok {
		return 0, fmt.Errorf("invalid duration unit: %q", d.Unit)
	}
	value := d.Value
	if value < 0 {
		value = -value
	}
	// No overflow: value is at most MaxDurationValue.
	seconds := value * unitSeconds
	if seconds > MaxDurationSeconds {
		return 0, fmt.Errorf("%s", durationTooLargeMessage(fmt.Sprintf("'%d%s'", d.Value, d.Unit)))
	}
	return seconds, nil
}

// ValidateDuration returns an error if d is not safe to put into SQL: the
// value must be between -MaxDurationValue and MaxDurationValue, the unit
// one of s, m, h, d, w, and the duration not longer than MaxDurationSeconds.
func ValidateDuration(d Duration) error {
	_, err := durationSeconds(d)
	return err
}

// ValidateDurations returns an error if the durations of one ago() call are
// not safe: each duration must be valid (see ValidateDuration) and their
// total must not be longer than MaxDurationSeconds. The SQL generators call
// it before they write an interval, because a host can build a Duration
// without the parser.
func ValidateDurations(durations []Duration) error {
	var total int64
	for _, d := range durations {
		seconds, err := durationSeconds(d)
		if err != nil {
			return err
		}
		// No overflow: each term and the total before it are at most
		// MaxDurationSeconds.
		total += seconds
		if total > MaxDurationSeconds {
			return fmt.Errorf("%s", durationTooLargeMessage("of ago()"))
		}
	}
	return nil
}

type FunctionCall struct {
	Name          string
	DurationArgs  []Duration
	Unit          string
	Timezone      string
	ParameterArgs []*Parameter
}

type Expression struct {
	Key           Key
	Operator      string
	Value         any
	ValueType     literal.LiteralKind
	Values        []any
	ValuesType    *string
	ValuesTypes   []literal.LiteralKind
	Range         Range
	OperatorRange *Range
	ValueRange    *Range
	ValueRanges   []Range
}

var daysInMonth = [...]int{31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31}

var dateLiteralRE = regexp.MustCompile(`^([0-9]{4})-([0-9]{2})-([0-9]{2})(?:T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]{1,9})?(?:Z|[+-]([0-9]{2}):?([0-9]{2}))?)?$`)

// isDateLiteral reports if text is a correct ISO-8601 date or datetime: the
// form of a date without quotes. The same rule in the three languages.
func isDateLiteral(text string) bool {
	match := dateLiteralRE.FindStringSubmatch(text)
	if match == nil {
		return false
	}
	var part [8]int
	for i := range part {
		// The pattern permits only digits, or no text for an absent part.
		part[i], _ = strconv.Atoi(match[i+1])
	}
	year, month, day := part[0], part[1], part[2]
	if year < 1 || month < 1 || month > 12 {
		return false
	}
	days := daysInMonth[month-1]
	if month == 2 && year%4 == 0 && (year%100 != 0 || year%400 == 0) {
		days = 29
	}
	return day >= 1 && day <= days &&
		part[3] <= 23 && part[4] <= 59 && part[5] <= 59 &&
		part[6] <= 23 && part[7] <= 59
}

func convertUnquotedValue(value string) (any, literal.LiteralKind) {
	if i, err := strconv.ParseInt(value, 10, 64); err == nil {
		return i, literal.Integer
	}
	if u, err := strconv.ParseUint(value, 10, 64); err == nil {
		return u, literal.BigInt
	}
	if f, err := strconv.ParseFloat(value, 64); err == nil {
		return f, literal.Float
	}
	if isDateLiteral(value) {
		return value, literal.Date
	}
	return value, literal.Column
}

func NewExpression(key Key, operator string, value string, valueIsString bool) (*Expression, error) {
	if operator != OpTruthy && !validKeyValueOperators[operator] {
		return nil, fmt.Errorf("invalid operator: %s", operator)
	}
	if len(key.Segments) == 0 {
		return nil, fmt.Errorf("empty key")
	}

	expr := &Expression{
		Key:      key,
		Operator: operator,
	}

	if valueIsString {
		expr.Value = value
		expr.ValueType = literal.String
	} else {
		expr.Value, expr.ValueType = convertUnquotedValue(value)
	}

	return expr, nil
}

func NewFunctionCallExpression(key Key, operator string, fc *FunctionCall) *Expression {
	return &Expression{
		Key:       key,
		Operator:  operator,
		Value:     fc,
		ValueType: literal.Function,
	}
}

func NewParameterExpression(key Key, operator string, param *Parameter) *Expression {
	return &Expression{
		Key:       key,
		Operator:  operator,
		Value:     param,
		ValueType: literal.Parameter,
	}
}

func NewInExpression(key Key, operator string, values []any, valuesType *string, valuesTypes []literal.LiteralKind) *Expression {
	return &Expression{
		Key:         key,
		Operator:    operator,
		Values:      values,
		ValuesType:  valuesType,
		ValuesTypes: valuesTypes,
	}
}
