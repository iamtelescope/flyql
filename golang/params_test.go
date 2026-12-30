package flyql_test

import (
	"encoding/json"
	"math/big"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v3"
	"github.com/iamtelescope/flyql/golang/v3/generators/clickhouse"
	"github.com/iamtelescope/flyql/golang/v3/generators/postgresql"
	"github.com/iamtelescope/flyql/golang/v3/generators/starrocks"
	"github.com/iamtelescope/flyql/golang/v3/literal"
	"github.com/iamtelescope/flyql/golang/v3/matcher"
)

type paramsCase struct {
	Name     string         `json:"name"`
	Input    string         `json:"input"`
	Params   map[string]any `json:"params"`
	Expected []struct {
		Name       string `json:"name"`
		Positional bool   `json:"positional"`
		Location   string `json:"location"`
	} `json:"expected"`
	ExpectedRanges        [][]int               `json:"expected_ranges"`
	AllowUnused           bool                  `json:"allow_unused"`
	Interpolate           bool                  `json:"interpolate"`
	Modifiers             []string              `json:"modifiers"`
	ExpectedValue         any                   `json:"expected_value"`
	ExpectedResult        string                `json:"expected_result"`
	ExpectedErrorContains string                `json:"expected_error_contains"`
	ExpectedValues        []any                 `json:"expected_values"`
	ExpectedValuesTypes   []literal.LiteralKind `json:"expected_values_types"`
	ExpectedArguments     []any                 `json:"expected_arguments"`
	ExpectedValueType     literal.LiteralKind   `json:"expected_value_type"`
}

// withMarkers changes the marker texts of the fixtures to Unset and ColumnRef.
func withMarkers(value any) any {
	switch v := value.(type) {
	case string:
		if v == "__flyql_unset__" {
			return flyql.Unset
		}
	case []any:
		for i := range v {
			v[i] = withMarkers(v[i])
		}
	case map[string]any:
		if name, ok := v["$columnref"].(string); ok {
			return flyql.ColumnRef{Name: name}
		}
		for k := range v {
			v[k] = withMarkers(v[k])
		}
	}
	return value
}

// jsonNumbers changes each json.Number to an int or a float64.
func jsonNumbers(value any) any {
	switch v := value.(type) {
	case json.Number:
		if n, err := v.Int64(); err == nil {
			return int(n)
		}
		f, _ := v.Float64()
		return f
	case []any:
		for i := range v {
			v[i] = jsonNumbers(v[i])
		}
	case map[string]any:
		for k := range v {
			v[k] = jsonNumbers(v[k])
		}
	}
	return value
}

func loadParamsCases(t *testing.T, name string) []paramsCase {
	t.Helper()
	data, err := os.ReadFile(filepath.Join("..", "tests-data", "params", name+".json"))
	if err != nil {
		t.Fatalf("read fixture: %v", err)
	}
	var suite struct {
		Tests []paramsCase `json:"tests"`
	}
	decoder := json.NewDecoder(strings.NewReader(string(data)))
	decoder.UseNumber()
	if err := decoder.Decode(&suite); err != nil {
		t.Fatalf("parse fixture: %v", err)
	}
	if len(suite.Tests) == 0 {
		t.Fatal("the fixture has no cases")
	}
	for i := range suite.Tests {
		jsonNumbers(suite.Tests[i].Params)
		withMarkers(suite.Tests[i].Params)
		jsonNumbers(suite.Tests[i].ExpectedValues)
		jsonNumbers(suite.Tests[i].ExpectedArguments)
	}
	return suite.Tests
}

func mustParse(t *testing.T, text string) *flyql.Node {
	t.Helper()
	res, err := flyql.Parse(text)
	if err != nil {
		t.Fatalf("parse %q: %v", text, err)
	}
	return res.Root
}

func mustBind(t *testing.T, text string, params map[string]any) *flyql.Node {
	t.Helper()
	root := mustParse(t, text)
	if err := flyql.BindParams(root, params); err != nil {
		t.Fatalf("bind %q: %v", text, err)
	}
	return root
}

func firstLeaf(n *flyql.Node) *flyql.Expression {
	if n == nil {
		return nil
	}
	if n.Expression != nil {
		return n.Expression
	}
	if e := firstLeaf(n.Left); e != nil {
		return e
	}
	return firstLeaf(n.Right)
}

// bindCase binds the case. It returns nil for a case that expects an error.
func bindCase(t *testing.T, tc paramsCase) *flyql.Expression {
	t.Helper()
	root := mustParse(t, tc.Input)
	modifiers := flyql.DefaultModifierRegistry()
	for _, name := range tc.Modifiers {
		if err := modifiers.Register(testModifiers[name]); err != nil {
			t.Fatalf("register: %v", err)
		}
	}
	err := flyql.BindParamsWithOptions(root, tc.Params, flyql.BindOptions{
		AllowUnused: tc.AllowUnused,
		Interpolate: tc.Interpolate,
		Modifiers:   modifiers,
	})
	if tc.ExpectedResult == "error" {
		if err == nil || !strings.Contains(err.Error(), tc.ExpectedErrorContains) {
			t.Fatalf("error = %v, want %q", err, tc.ExpectedErrorContains)
		}
		return nil
	}
	if err != nil {
		t.Fatalf("bind: %v", err)
	}
	return firstLeaf(root)
}

func TestParamsEnumerate(t *testing.T) {
	for _, tc := range loadParamsCases(t, "enumerate") {
		t.Run(tc.Name, func(t *testing.T) {
			refs := flyql.ParametersWithOptions(mustParse(t, tc.Input), flyql.ParametersOptions{Interpolate: tc.Interpolate})
			if len(refs) != len(tc.Expected) {
				t.Fatalf("got %d parameters (%+v), want %d", len(refs), refs, len(tc.Expected))
			}
			for i, want := range tc.Expected {
				got := refs[i]
				if got.Name != want.Name || got.Positional != want.Positional || got.Location != want.Location {
					t.Errorf("parameter %d = %+v, want %+v", i, got, want)
				}
			}
			for i, want := range tc.ExpectedRanges {
				got := refs[i].Range
				if want == nil {
					if got != nil {
						t.Errorf("range %d = %+v, want nil", i, *got)
					}
				} else if got == nil || got.Start != want[0] || got.End != want[1] {
					t.Errorf("range %d = %+v, want %v", i, got, want)
				}
			}
		})
	}
	if refs := flyql.Parameters(nil); len(refs) != 0 {
		t.Errorf("Parameters(nil) = %v, want no parameters", refs)
	}
}

func TestParamsBindOptions(t *testing.T) {
	for _, tc := range loadParamsCases(t, "bind_options") {
		t.Run(tc.Name, func(t *testing.T) { bindCase(t, tc) })
	}
}

func TestParamsList(t *testing.T) {
	for _, tc := range loadParamsCases(t, "list") {
		t.Run(tc.Name, func(t *testing.T) {
			expr := bindCase(t, tc)
			if expr == nil {
				return
			}
			if len(expr.Values) != len(tc.ExpectedValues) || len(expr.ValuesTypes) != len(tc.ExpectedValuesTypes) {
				t.Fatalf("values = %v %v, want %v %v", expr.Values, expr.ValuesTypes, tc.ExpectedValues, tc.ExpectedValuesTypes)
			}
			for i := range tc.ExpectedValues {
				if expr.Values[i] != tc.ExpectedValues[i] || expr.ValuesTypes[i] != tc.ExpectedValuesTypes[i] {
					t.Errorf("value %d = %#v %v, want %#v %v", i, expr.Values[i], expr.ValuesTypes[i], tc.ExpectedValues[i], tc.ExpectedValuesTypes[i])
				}
			}
			if expr.Value != nil || expr.ValueType != "" {
				t.Errorf("value = %v %q, want no value", expr.Value, expr.ValueType)
			}
		})
	}
}

func TestParamsListAcceptsTypedSlices(t *testing.T) {
	cases := []struct {
		value any
		kind  literal.LiteralKind
	}{
		{[]string{"a"}, literal.String},
		{[]int{1}, literal.Integer},
		{[]int64{1}, literal.Integer},
		{[]float64{1.5}, literal.Float},
		{[]bool{true}, literal.Boolean},
	}
	for _, tc := range cases {
		expr := firstLeaf(mustBind(t, "a in $x", map[string]any{"x": tc.value}))
		if len(expr.Values) != 1 || expr.ValuesTypes[0] != tc.kind {
			t.Errorf("%T: values = %v %v", tc.value, expr.Values, expr.ValuesTypes)
		}
		err := flyql.BindParams(mustParse(t, "a = $x"), map[string]any{"x": tc.value})
		if err == nil || !strings.Contains(err.Error(), "array value for scalar parameter: $x") {
			t.Errorf("%T as a scalar: error = %v", tc.value, err)
		}
	}
	if err := flyql.BindParams(mustParse(t, "a in $x"), map[string]any{"x": []byte("ab")}); err == nil {
		t.Error("[]byte is not a list, want an error")
	}
}

func TestParamsTransformerArgs(t *testing.T) {
	for _, tc := range loadParamsCases(t, "transformer_args") {
		t.Run(tc.Name, func(t *testing.T) {
			expr := bindCase(t, tc)
			if expr == nil {
				return
			}
			if got := expr.Key.Transformers[0].Arguments; !reflect.DeepEqual(got, tc.ExpectedArguments) {
				t.Errorf("arguments = %#v, want %#v", got, tc.ExpectedArguments)
			}
		})
	}
}

func TestParamsTransformerArgsNumberTypes(t *testing.T) {
	cases := []struct{ value, want any }{
		{int64(5), 5},
		{uint8(5), 5},
		{big.NewInt(5), 5},
		{float32(1.5), 1.5},
	}
	for _, tc := range cases {
		expr := firstLeaf(mustBind(t, "a|f($x) = 1", map[string]any{"x": tc.value}))
		if got := expr.Key.Transformers[0].Arguments[0]; got != tc.want {
			t.Errorf("%T: argument = %#v, want %#v", tc.value, got, tc.want)
		}
	}
	for _, value := range []any{^uint64(0), new(big.Int).Lsh(big.NewInt(1), 70)} {
		if err := flyql.BindParams(mustParse(t, "a|f($x) = 1"), map[string]any{"x": value}); err == nil {
			t.Errorf("%T out of range: want an error", value)
		}
	}
}

type paramsDialect struct {
	name  string
	where func(*flyql.Node) (string, error)
}

func paramsDialects() []paramsDialect {
	ch := map[string]*clickhouse.Column{}
	pg := map[string]*postgresql.Column{}
	sr := map[string]*starrocks.Column{}
	for _, name := range []string{"host", "tags"} {
		ch[name] = clickhouse.NewColumn(clickhouse.ColumnDef{Name: name, Type: "String"})
		pg[name] = postgresql.NewColumn(postgresql.ColumnDef{Name: name, Type: "text"})
		sr[name] = starrocks.NewColumn(starrocks.ColumnDef{Name: name, Type: "STRING"})
	}
	ch["code"] = clickhouse.NewColumn(clickhouse.ColumnDef{Name: "code", Type: "Int64"})
	pg["code"] = postgresql.NewColumn(postgresql.ColumnDef{Name: "code", Type: "bigint"})
	sr["code"] = starrocks.NewColumn(starrocks.ColumnDef{Name: "code", Type: "BIGINT"})
	return []paramsDialect{
		{"clickhouse", func(n *flyql.Node) (string, error) { return clickhouse.ToSQLWhere(n, ch) }},
		{"postgresql", func(n *flyql.Node) (string, error) { return postgresql.ToSQLWhere(n, pg) }},
		{"starrocks", func(n *flyql.Node) (string, error) { return starrocks.ToSQLWhere(n, sr) }},
	}
}

func TestParamsSQLEqualsTheLiteral(t *testing.T) {
	cases := []struct {
		query   string
		value   any
		literal string
	}{
		{"host in $x", []any{"a", "b'c"}, `host in ['a', "b'c"]`},
		{"host not in $x", []string{"a"}, "host not in ['a']"},
		{"code in $x", []int64{1, 2}, "code in [1, 2]"},
		{"host in $x", []any{}, "host in []"},
		{"not code in $x", []int{1}, "not code in [1]"},
		{"tags|split($x) has 'x'", ";", "tags|split(';') has 'x'"},
		{"tags|split($x) has 'x'", "'", `tags|split("'") has 'x'`},
		{"tags|split($x) has 'x'", `\`, `tags|split("\\") has 'x'`},
		{"tags|split($x) has 'x'", "') OR 1=1 --", `tags|split("') OR 1=1 --") has 'x'`},
	}
	for _, dialect := range paramsDialects() {
		for _, tc := range cases {
			got, err := dialect.where(mustBind(t, tc.query, map[string]any{"x": tc.value}))
			if err != nil {
				t.Errorf("%s: %s: %v", dialect.name, tc.query, err)
				continue
			}
			want, err := dialect.where(mustParse(t, tc.literal))
			if err != nil {
				t.Errorf("%s: %s: %v", dialect.name, tc.literal, err)
				continue
			}
			if got != want {
				t.Errorf("%s: %s = %s, want %s", dialect.name, tc.query, got, want)
			}
		}
	}
}

func TestParamsUnboundIsRefused(t *testing.T) {
	cases := map[string]string{
		"host in $x":             "unbound parameter '$x'",
		"tags|split($x) has 'x'": "unbound parameter '$x' in transformer argument",
		"tags|split($x)":         "unbound parameter '$x' in transformer argument",
		"not tags|split($x)":     "unbound parameter '$x' in transformer argument",
	}
	for query, want := range cases {
		for _, dialect := range paramsDialects() {
			if _, err := dialect.where(mustParse(t, query)); err == nil || !strings.Contains(err.Error(), want) {
				t.Errorf("%s: %s: error = %v, want %q", dialect.name, query, err, want)
			}
		}
		if _, err := matcher.Match(query, map[string]any{"host": "a", "tags": "a"}); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("matcher: %s: error = %v, want %q", query, err, want)
		}
	}
}

func TestParamsMatcher(t *testing.T) {
	root := mustBind(t, "tags|split($s) has 'b' and host in $h", map[string]any{"s": ";", "h": []string{"x", "y"}})
	for tags, want := range map[string]bool{"a;b": true, "a,b": false} {
		record := matcher.NewRecord(map[string]any{"tags": tags, "host": "y"})
		got, err := matcher.NewEvaluator().Evaluate(root, record)
		if err != nil {
			t.Fatalf("evaluate: %v", err)
		}
		if got != want {
			t.Errorf("tags %q = %v, want %v", tags, got, want)
		}
	}
}
