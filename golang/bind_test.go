package flyql

import (
	"strings"
	"testing"

	"github.com/iamtelescope/flyql/golang/v2/literal"
)

// firstExpression returns the first Expression found in an AST (depth-first).
func firstExpression(n *Node) *Expression {
	if n == nil {
		return nil
	}
	if n.Expression != nil {
		return n.Expression
	}
	if e := firstExpression(n.Left); e != nil {
		return e
	}
	return firstExpression(n.Right)
}

func TestBindNamedParameter(t *testing.T) {
	res, err := Parse("a=$x")
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if err := BindParams(res.Root, map[string]any{"x": 42}); err != nil {
		t.Fatalf("bind: %v", err)
	}
	expr := firstExpression(res.Root)
	if expr == nil {
		t.Fatalf("expected expression")
	}
	if expr.Value != 42 {
		t.Errorf("value = %v, want 42", expr.Value)
	}
	if expr.ValueType != literal.Integer {
		t.Errorf("type = %v, want Integer", expr.ValueType)
	}
}

func TestBindStringParameter(t *testing.T) {
	res, err := Parse(`who=$name`)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if err := BindParams(res.Root, map[string]any{"name": "Alice"}); err != nil {
		t.Fatalf("bind: %v", err)
	}
	expr := firstExpression(res.Root)
	if expr.Value != "Alice" {
		t.Errorf("value = %v, want Alice", expr.Value)
	}
	if expr.ValueType != literal.String {
		t.Errorf("type = %v, want String", expr.ValueType)
	}
}

func TestBindInList(t *testing.T) {
	res, err := Parse(`a in [$x, $y]`)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if err := BindParams(res.Root, map[string]any{"x": "a", "y": "b"}); err != nil {
		t.Fatalf("bind: %v", err)
	}
	expr := firstExpression(res.Root)
	if len(expr.Values) != 2 {
		t.Fatalf("values len = %d, want 2", len(expr.Values))
	}
	if expr.Values[0] != "a" || expr.Values[1] != "b" {
		t.Errorf("values = %v, want [a b]", expr.Values)
	}
	if len(expr.ValuesTypes) != 2 || expr.ValuesTypes[0] != literal.String || expr.ValuesTypes[1] != literal.String {
		t.Errorf("value types = %v, want [string string]", expr.ValuesTypes)
	}
}

func TestBindAgoFunction(t *testing.T) {
	res, err := Parse(`a=ago($d)`)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if err := BindParams(res.Root, map[string]any{"d": "5m"}); err != nil {
		t.Fatalf("bind: %v", err)
	}
	fc, ok := firstExpression(res.Root).Value.(*FunctionCall)
	if !ok {
		t.Fatalf("value is %T, want *FunctionCall", firstExpression(res.Root).Value)
	}
	if len(fc.DurationArgs) != 1 {
		t.Fatalf("duration args len = %d, want 1", len(fc.DurationArgs))
	}
	if fc.DurationArgs[0].Value != 5 || fc.DurationArgs[0].Unit != "m" {
		t.Errorf("duration = %+v, want {5 m}", fc.DurationArgs[0])
	}
	if len(fc.ParameterArgs) != 0 {
		t.Errorf("parameter args should be cleared, got %v", fc.ParameterArgs)
	}
}

func TestBindMissingParameter(t *testing.T) {
	res, err := Parse("a=$x")
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if err := BindParams(res.Root, map[string]any{}); err == nil {
		t.Errorf("expected error for missing parameter")
	}
}

func TestBindExtraParameter(t *testing.T) {
	res, err := Parse("a=$x")
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if err := BindParams(res.Root, map[string]any{"x": 1, "y": 2}); err == nil {
		t.Errorf("expected error for extra parameter")
	}
}

func TestBindPositional(t *testing.T) {
	res, err := Parse("a=$1")
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if err := BindParams(res.Root, map[string]any{"1": 42}); err != nil {
		t.Fatalf("bind: %v", err)
	}
	if firstExpression(res.Root).Value != 42 {
		t.Errorf("value = %v, want 42", firstExpression(res.Root).Value)
	}
}

func TestBindNilValue(t *testing.T) {
	res, err := Parse("a=$x")
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if err := BindParams(res.Root, map[string]any{"x": nil}); err != nil {
		t.Fatalf("bind: %v", err)
	}
	if firstExpression(res.Root).Value != nil {
		t.Errorf("value = %v, want nil", firstExpression(res.Root).Value)
	}
	if firstExpression(res.Root).ValueType != literal.Null {
		t.Errorf("type = %v, want Null", firstExpression(res.Root).ValueType)
	}
}

// A Duration goes into SQL as text, so its value must be in a small range and
// its unit one of the known units. See the security audit of 2026-12-06 (F02).
func TestValidateDuration(t *testing.T) {
	bad := []Duration{
		{Value: 1_000_000_000, Unit: "s"},
		{Value: -1_000_000_000, Unit: "s"},
		{Value: 5, Unit: "x"},
		{Value: 5, Unit: "SECOND) OR TRUE --"},
		{Value: 5, Unit: ""},
		// More than 999,999,999 seconds (security audit recheck of 2026-12-07, F10).
		{Value: 999_999_999, Unit: "w"},
		{Value: 1654, Unit: "w"},
		{Value: -1654, Unit: "w"},
		{Value: 11575, Unit: "d"},
	}
	for _, d := range bad {
		if err := ValidateDuration(d); err == nil {
			t.Errorf("ValidateDuration(%+v) = nil, want error", d)
		}
	}
	good := []Duration{{Value: 999_999_999, Unit: "s"}, {Value: 1653, Unit: "w"}, {Value: -5, Unit: "m"}, {Value: 0, Unit: "s"}}
	for _, d := range good {
		if err := ValidateDuration(d); err != nil {
			t.Errorf("ValidateDuration(%+v) = %v, want nil", d, err)
		}
	}
}

func TestBindRejectsUnsafeDuration(t *testing.T) {
	values := []any{
		"1000000000s", "-1000000000s", " 5s", "1_0s", "+5s", "5.0s", "\u0665s", "s",
		Duration{Value: 1_000_000_000, Unit: "s"},
		Duration{Value: 5, Unit: "x"},
		// More than 999,999,999 seconds.
		"1654w", "-1654w", "11575d", "277778h", "16666667m", "999999999w",
		Duration{Value: 1654, Unit: "w"},
	}
	for _, value := range values {
		res, err := Parse("created=ago($d)")
		if err != nil {
			t.Fatalf("parse: %v", err)
		}
		if err := BindParams(res.Root, map[string]any{"d": value}); err == nil {
			t.Errorf("BindParams with %#v = nil, want error", value)
		}
	}
}

func TestBindAcceptsDurationStringAtTheLimit(t *testing.T) {
	cases := map[string]int64{"999999999s": 999999999, "-5m": -5}
	for text, want := range cases {
		res, err := Parse("created=ago($d)")
		if err != nil {
			t.Fatalf("parse: %v", err)
		}
		if err := BindParams(res.Root, map[string]any{"d": text}); err != nil {
			t.Fatalf("bind %q: %v", text, err)
		}
		fc := firstExpression(res.Root).Value.(*FunctionCall)
		if got := fc.DurationArgs[0].Value; got != want {
			t.Errorf("bind %q value = %d, want %d", text, got, want)
		}
	}
}

// The limit of 999,999,999 seconds also applies to the total of the
// durations of one ago() call. See the security audit recheck of 2026-12-07
// (F10).
func TestValidateDurations(t *testing.T) {
	good := [][]Duration{
		nil,
		{{Value: 999_999_999, Unit: "s"}},
		{{Value: 1653, Unit: "w"}, {Value: 3, Unit: "d"}, {Value: 1, Unit: "h"}, {Value: 46, Unit: "m"}, {Value: 39, Unit: "s"}},
	}
	for _, durations := range good {
		if err := ValidateDurations(durations); err != nil {
			t.Errorf("ValidateDurations(%+v) = %v, want nil", durations, err)
		}
	}
	bad := [][]Duration{
		{{Value: 1653, Unit: "w"}, {Value: 4, Unit: "d"}},
		{{Value: 1653, Unit: "w"}, {Value: -4, Unit: "d"}},
		{{Value: 999_999_999, Unit: "s"}, {Value: 1, Unit: "s"}},
		{{Value: 1, Unit: "s"}, {Value: 5, Unit: "x"}},
	}
	for _, durations := range bad {
		if err := ValidateDurations(durations); err == nil {
			t.Errorf("ValidateDurations(%+v) = nil, want error", durations)
		}
	}
}

func TestBindChecksTheTotalOfDurations(t *testing.T) {
	res, err := Parse("created=ago($a, $b)")
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if err := BindParams(res.Root, map[string]any{"a": "1653w", "b": "3d"}); err != nil {
		t.Fatalf("bind at the limit: %v", err)
	}

	res, err = Parse("created=ago($a, $b)")
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	err = BindParams(res.Root, map[string]any{"a": "1653w", "b": "4d"})
	if err == nil || !strings.Contains(err.Error(), "too large") {
		t.Fatalf("bind above the limit = %v, want a duration error", err)
	}
}
