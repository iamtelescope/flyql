package flyql_test

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v3"
	"github.com/iamtelescope/flyql/golang/v3/flyqltype"
	"github.com/iamtelescope/flyql/golang/v3/matcher"
)

func TestParamsMarkers(t *testing.T) {
	for _, tc := range append(loadParamsCases(t, "column_ref"), loadParamsCases(t, "unset")...) {
		t.Run(tc.Name, func(t *testing.T) {
			expr := bindCase(t, tc)
			if expr == nil {
				return
			}
			if tc.ExpectedValues != nil {
				if fmt.Sprint(expr.Values) != fmt.Sprint(tc.ExpectedValues) || !reflect.DeepEqual(expr.ValuesTypes, tc.ExpectedValuesTypes) {
					t.Errorf("values = %v %v, want %v %v", expr.Values, expr.ValuesTypes, tc.ExpectedValues, tc.ExpectedValuesTypes)
				}
				return
			}
			if expr.Value != tc.ExpectedValue || expr.ValueType != tc.ExpectedValueType {
				t.Errorf("value = %v %v, want %v %v", expr.Value, expr.ValueType, tc.ExpectedValue, tc.ExpectedValueType)
			}
			if expr.Values != nil || expr.ValuesTypes != nil {
				t.Errorf("values = %v %v, want nil", expr.Values, expr.ValuesTypes)
			}
		})
	}
}

// treeShape gives the parts of a tree that must be the same.
func treeShape(n *flyql.Node) string {
	if n == nil {
		return "nil"
	}
	if e := n.Expression; e != nil {
		return fmt.Sprintf("[%v %s %s %v %s %v]", n.Negated, e.Key.Raw, e.Operator, e.Value, e.ValueType, e.Values)
	}
	return fmt.Sprintf("(%v %s %s %s)", n.Negated, n.BoolOperator, treeShape(n.Left), treeShape(n.Right))
}

func TestUnsetRemovesTheCondition(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "tests-data", "params", "unset_tree.json"))
	if err != nil {
		t.Fatal(err)
	}
	var suite struct {
		Tests []struct {
			Name          string  `json:"name"`
			Input         string  `json:"input"`
			ExpectedQuery *string `json:"expected_query"`
		} `json:"tests"`
	}
	if err := json.Unmarshal(raw, &suite); err != nil || len(suite.Tests) == 0 {
		t.Fatalf("no cases: %v", err)
	}
	unset := map[string]any{"x": flyql.Unset}
	for _, tc := range suite.Tests {
		t.Run(tc.Name, func(t *testing.T) {
			root := mustBind(t, tc.Input, unset)
			if tc.ExpectedQuery != nil {
				if got, want := treeShape(root), treeShape(mustParse(t, *tc.ExpectedQuery)); got != want {
					t.Errorf("tree = %s, want %s", got, want)
				}
				return
			}
			if root.Negated || root.BoolOperator != "and" || root.Right != nil || root.Left.Negated {
				t.Errorf("tree = %s, want one constant", treeShape(root))
			}
			if e := root.Left.Expression; e.Value != true || e.ValueType != "constant" {
				t.Errorf("value = %v %s, want the constant true", e.Value, e.ValueType)
			}
		})
	}
	leaf := mustParse(t, "not a = $x").Left
	if err := flyql.BindParams(leaf, unset); err != nil || leaf.Negated || leaf.Expression.Value != true {
		t.Errorf("one leaf = %s (%v), want the constant true", treeShape(leaf), err)
	}
}

func TestUnsetAfterAFailedBind(t *testing.T) {
	root := mustParse(t, "a = $x or b = $y")
	if err := flyql.BindParams(root, map[string]any{"x": flyql.Unset}); err == nil {
		t.Fatal("want an error")
	}
	if err := flyql.BindParams(root, map[string]any{"x": flyql.Unset, "y": int64(1)}); err != nil {
		t.Fatal(err)
	}
	if got, want := treeShape(root), treeShape(mustParse(t, "b = 1")); got != want {
		t.Errorf("tree = %s, want %s", got, want)
	}
}

func TestUnsetInASharedGroup(t *testing.T) {
	group := mustParse(t, "a = 1 and not (b = $x and c = 1)").Right
	root := mustParse(t, "a = 1 or b = 1")
	root.Left, root.Right = group, group
	if err := flyql.BindParams(root, map[string]any{"x": flyql.Unset}); err != nil {
		t.Fatal(err)
	}
	if got, want := treeShape(root), treeShape(mustParse(t, "not c = 1 or not c = 1")); got != want {
		t.Errorf("tree = %s, want %s", got, want)
	}
	if got, err := matcher.NewEvaluator().Evaluate(group, matcher.NewRecord(map[string]any{"c": 1})); err != nil || got {
		t.Errorf("group = %v (%v), want false", got, err)
	}
}

func TestMarkerInAListForAModifier(t *testing.T) {
	for _, marker := range []any{flyql.Unset, flyql.ColumnRef{Name: "b"}} {
		modifiers := flyql.DefaultModifierRegistry()
		if err := modifiers.Register(flyql.Modifier{Name: "csv", Apply: func(v any) (string, error) { return fmt.Sprint(v), nil }}); err != nil {
			t.Fatal(err)
		}
		err := flyql.BindParamsWithOptions(mustParse(t, "a = '${x:csv}'"), map[string]any{"x": []any{int64(1), marker}},
			flyql.BindOptions{Interpolate: true, Modifiers: modifiers})
		if err == nil || !strings.Contains(err.Error(), "is not allowed here: $x") {
			t.Errorf("%v: error = %v", marker, err)
		}
	}
}

func TestParamsMarkersSQL(t *testing.T) {
	for _, dialect := range paramsDialects() {
		yes, code := "TRUE", `"code"`
		switch dialect.name {
		case "clickhouse":
			yes, code = "1", "code"
		case "starrocks":
			code = "`code`"
		}
		for query, want := range map[string]string{
			"host = $x and code = 1": code + " = 1",
			"host != $x":             yes,
			"not host = $x":          yes,
			"code = 1 and (host in $x or code = 2 or code = 3)": code + " = 1 AND (" + code + " = 2 OR " + code + " = 3)",
			// The database does not read the key, so it can be unknown.
			"zzz = $x": yes,
		} {
			got, err := dialect.where(mustBind(t, query, map[string]any{"x": flyql.Unset}))
			if err != nil || got != want {
				t.Errorf("%s: %s = %q (%v), want %q", dialect.name, query, got, err, want)
			}
		}
		for query, literal := range map[string]string{"host = $x": "host = tags", "host in [$x, 'v']": "host in [tags, 'v']"} {
			got, err := dialect.where(mustBind(t, query, map[string]any{"x": flyql.ColumnRef{Name: "tags"}}))
			want, wantErr := dialect.where(mustParse(t, literal))
			if err != nil || wantErr != nil || got != want {
				t.Errorf("%s: %s = %q (%v), want %q (%v)", dialect.name, query, got, err, want, wantErr)
			}
		}
		_, err := dialect.where(mustBind(t, "host = $x", map[string]any{"x": flyql.ColumnRef{Name: "zzz"}}))
		if err == nil || err.Error() != "unknown column: zzz" {
			t.Errorf("%s: error = %v, want an unknown column", dialect.name, err)
		}
		// A list of columns is correct for a column of any type.
		inList, err := dialect.where(mustBind(t, "code in $x", map[string]any{"x": []any{flyql.ColumnRef{Name: "code"}}}))
		if err != nil || inList != code+" IN ("+code+")" {
			t.Errorf("%s: list of columns = %q (%v)", dialect.name, inList, err)
		}
		// Only a parameter can give a pattern that is one backslash.
		want := strings.Replace(code, "code", "host", 1) + ` LIKE '\\\\'`
		if dialect.name == "postgresql" {
			want = `"host" LIKE E'\\\\'`
		}
		got, err := dialect.where(mustBind(t, "host like $x", map[string]any{"x": `\`}))
		if err != nil || got != want {
			t.Errorf("%s: pattern = %q (%v), want %q", dialect.name, got, err, want)
		}
	}
}

func TestParamsMarkersMatcher(t *testing.T) {
	columns := map[string]*flyql.Column{}
	for name, kind := range map[string]flyqltype.Type{"a": flyqltype.String, "c": flyqltype.String, "j": flyqltype.JSON, "t": flyqltype.Array, "p.q": flyqltype.String} {
		col := flyql.NewColumn(name, kind)
		columns[name] = &col
	}
	schema := flyql.NewColumnSchema(columns)
	unset, column := map[string]any{"x": flyql.Unset}, map[string]any{"x": flyql.ColumnRef{Name: "c"}}
	cases := []struct {
		query  string
		params map[string]any
		record map[string]any
		schema bool
		want   bool
		err    string
	}{
		{"a = $x and b = 1", unset, map[string]any{"a": "v", "b": 1}, false, true, ""},
		{"a = $x and b = 1", unset, map[string]any{"a": "v", "b": 2}, false, false, ""},
		{"a != $x", unset, map[string]any{"a": "v"}, false, true, ""},
		{"a != $x or b = 1", unset, map[string]any{"b": 2}, false, false, ""},
		{"a != $x or b = 1", unset, map[string]any{"b": 1}, false, true, ""},
		{"a = $x", column, map[string]any{"a": "v", "c": "v"}, true, true, ""},
		{"a = $x", column, map[string]any{"a": "v", "c": "w"}, true, false, ""},
		{"a = zzz", nil, map[string]any{"a": "v", "zzz": "v"}, true, false, "unknown column: zzz"},
		{"a in ['v', zzz]", nil, map[string]any{"a": "v"}, true, false, "unknown column: zzz"},
		{"a = c.d", nil, map[string]any{"a": "v"}, true, false, "unknown column: c.d"},
		{"a = c|upper", nil, map[string]any{"a": "v"}, true, false, "unknown column: c|upper"},
		{"a = j.k", nil, map[string]any{"a": "v", "j": map[string]any{"k": "v"}}, true, true, ""},
		{"a", nil, map[string]any{"a": "v"}, true, true, ""},
		{"a = t.0", nil, map[string]any{"a": "v", "t": []any{"v"}}, true, true, ""},
		{"a in [t.0]", nil, map[string]any{"a": "v", "t": []any{"v"}}, true, true, ""},
		{"a = p.q", nil, map[string]any{"a": "v", "p": map[string]any{"q": "v"}}, true, true, ""},
		// With a schema, a field that the record does not have is nil.
		{"a = c", nil, map[string]any{"a": "c"}, true, false, ""},
		{"a in [c]", nil, map[string]any{"a": "c"}, true, false, ""},
		{"a like c", nil, map[string]any{"a": "c"}, true, false, ""},
		{"a ~ c", nil, map[string]any{"a": "c"}, true, false, ""},
		{"a has c", nil, map[string]any{"a": "c"}, true, false, ""},
		{"a != c", nil, map[string]any{"a": "c"}, true, false, ""},
		// With no schema, a name that the record does not have is a string.
		{"a = zzz", nil, map[string]any{"a": "zzz"}, false, true, ""},
	}
	for _, tc := range cases {
		evaluator := matcher.NewEvaluator()
		if tc.schema {
			evaluator = matcher.NewEvaluatorWithSchema(nil, "UTC", schema)
		}
		got, err := evaluator.Evaluate(mustBind(t, tc.query, tc.params), matcher.NewRecord(tc.record))
		message := ""
		if err != nil {
			message = err.Error()
		}
		if got != tc.want || message != tc.err {
			t.Errorf("%s on %v = %v %q, want %v %q", tc.query, tc.record, got, message, tc.want, tc.err)
		}
	}
}

func TestDiagnoseSkipsAConstant(t *testing.T) {
	schema := flyql.NewColumnSchema(map[string]*flyql.Column{})
	root := mustParse(t, "zzz = $x")
	if len(flyql.Diagnose(root, schema, nil)) == 0 {
		t.Fatal("want a diagnostic before the binding")
	}
	if err := flyql.BindParams(root, map[string]any{"x": flyql.Unset}); err != nil {
		t.Fatal(err)
	}
	if diags := flyql.Diagnose(root, schema, nil); len(diags) != 0 {
		t.Errorf("diagnostics = %+v, want none", diags)
	}
}
