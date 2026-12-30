package flyql_test

import (
	"encoding/json"
	"math/big"
	"reflect"
	"strconv"
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v3"
	"github.com/iamtelescope/flyql/golang/v3/columns"
	"github.com/iamtelescope/flyql/golang/v3/generators/clickhouse"
	"github.com/iamtelescope/flyql/golang/v3/generators/postgresql"
	"github.com/iamtelescope/flyql/golang/v3/generators/starrocks"
	"github.com/iamtelescope/flyql/golang/v3/literal"
	"github.com/iamtelescope/flyql/golang/v3/matcher"
)

func checkError(t *testing.T, name string, err error, want string) {
	t.Helper()
	if want == "" && err != nil || want != "" && (err == nil || !strings.Contains(err.Error(), want)) {
		t.Errorf("%.80s: error = %v, want %q", name, err, want)
	}
}

func TestListItemsLimit(t *testing.T) {
	const message = "too many items in list parameters: the limit is 100000"
	ids := make([]int, 50_000)
	cases := []struct {
		query  string
		params map[string]any
		want   string
	}{
		{"a in $x", map[string]any{"x": make([]int, 100_000)}, ""},
		{"a in $x or a not in $x", map[string]any{"x": ids}, ""},
		{"a in $x", map[string]any{"x": make([]any, 100_001)}, message},
		{"a in $x or a not in $x or b in $x", map[string]any{"x": ids}, message},
		{"a in $x or a not in $y or b in $z", map[string]any{"x": ids, "y": ids, "z": []string{""}}, message},
	}
	for _, tc := range cases {
		for _, interpolate := range []bool{false, true} {
			err := flyql.BindParamsWithOptions(mustParse(t, tc.query), tc.params, flyql.BindOptions{Interpolate: interpolate})
			checkError(t, tc.query, err, tc.want)
		}
	}
	// The limit is before the copy of the list.
	root := mustParse(t, "a in $x")
	large := make([]int, 5_000_000)
	if size := allocated(func() { _ = flyql.BindParams(root, map[string]any{"x": large}) }); size > 1<<20 {
		t.Errorf("a list above the limit: %d bytes allocated", size)
	}
}

func TestValueTextLimit(t *testing.T) {
	// The limit is in code points.
	params := map[string]any{"x": strings.Repeat("😀", 1_000_000), "y": "a", "z": []string{"a"}}
	query := strings.TrimSuffix(strings.Repeat("a = $x or ", 10), " or ")
	options := flyql.BindOptions{AllowUnused: true}
	checkError(t, query, flyql.BindParamsWithOptions(mustParse(t, query), params, options), "")
	for _, extra := range []string{"a = $y", "a in $z", "a in [$y]", "a|f($y) = 1"} {
		err := flyql.BindParamsWithOptions(mustParse(t, query+" or "+extra), params, options)
		checkError(t, extra, err, "parameter values are too long: the limit is 10000000 characters")
	}
}

func TestLongValuesLimit(t *testing.T) {
	number := new(big.Int).Exp(big.NewInt(10), big.NewInt(4000), nil)
	numbers := make([]*big.Int, 100)
	floats := make([]float64, 1000)
	for i := range numbers {
		numbers[i] = number
	}
	for i := range floats {
		floats[i] = 1e308
	}
	ref := flyql.ColumnRef{Name: "j." + strings.Repeat("k", 100_000)}
	for query, value := range map[string]any{"a in $x": numbers, "b in $x": floats, "a = $x": ref, "c in $x": []any{ref}} {
		root := mustParse(t, strings.TrimSuffix(strings.Repeat(query+" or ", 101), " or "))
		checkError(t, query, flyql.BindParams(root, map[string]any{"x": value}), "parameter values are too long")
	}
}

func TestBigIntInSQL(t *testing.T) {
	for _, text := range []string{"1", "18446744073709551615", "100000000000000000000"} {
		number, _ := new(big.Int).SetString(text, 10)
		for query, value := range map[string]any{"a|len = $x": number, "a|len in $x": []*big.Int{number, nil}} {
			root := mustParse(t, query)
			checkError(t, query, flyql.BindParams(root, map[string]any{"x": value}), "")
			for _, d := range dialects() {
				sql, err := d.where(root, "")
				checkError(t, d.name+" "+text, err, "")
				if !strings.Contains(sql, text) {
					t.Errorf("%s: %s", d.name, sql)
				}
			}
		}
	}
}

type dialect struct {
	name    string
	where   func(root *flyql.Node, rawIdentifier string) (string, error)
	sel     func(text string) error
	longest string
}

func dialects() []dialect {
	ch := func(raw string) map[string]*clickhouse.Column {
		return map[string]*clickhouse.Column{"a": clickhouse.NewColumn(clickhouse.ColumnDef{Name: "a", Type: "String", RawIdentifier: raw})}
	}
	pg := func(raw string) map[string]*postgresql.Column {
		return map[string]*postgresql.Column{"a": postgresql.NewColumn(postgresql.ColumnDef{Name: "a", Type: "text", RawIdentifier: raw})}
	}
	sr := func(raw string) map[string]*starrocks.Column {
		return map[string]*starrocks.Column{"a": starrocks.NewColumn(starrocks.ColumnDef{Name: "a", Type: "STRING", RawIdentifier: raw})}
	}
	// The longest chain of casts that each dialect accepts.
	return []dialect{
		{"clickhouse", func(root *flyql.Node, raw string) (string, error) { return clickhouse.ToSQLWhere(root, ch(raw)) },
			func(text string) error { _, err := clickhouse.ToSQLSelect(text, ch("")); return err }, "a" + strings.Repeat("|float", 6)},
		{"postgresql", func(root *flyql.Node, raw string) (string, error) { return postgresql.ToSQLWhere(root, pg(raw)) },
			func(text string) error { _, err := postgresql.ToSQLSelect(text, pg("")); return err }, "a|int|tofloat|float"},
		{"starrocks", func(root *flyql.Node, raw string) (string, error) { return starrocks.ToSQLWhere(root, sr(raw)) },
			func(text string) error { _, err := starrocks.ToSQLSelect(text, sr("")); return err }, "a" + strings.Repeat("|float", 4)},
	}
}

func TestCastLimit(t *testing.T) {
	const message = "too many transformers: the SQL has the column more than 100 times"
	for _, d := range dialects() {
		t.Run(d.name, func(t *testing.T) {
			for _, value := range []string{"a|float", d.longest} {
				_, err := d.where(mustParse(t, value+" = 0"), "")
				checkError(t, value, err, "")
				checkError(t, value, d.sel(value), "")
			}
			// Without the limit, the last chain does not end.
			for _, value := range []string{d.longest + "|toint|tofloat", d.longest + strings.Repeat("|float", 90)} {
				for _, query := range []string{value + " = 0", value + " in [1]", value, "not " + value} {
					_, err := d.where(mustParse(t, query), "")
					checkError(t, query, err, message)
				}
				checkError(t, value, d.sel(value), message)
			}
		})
	}
}

func TestTransformerSQLLimit(t *testing.T) {
	const message = "transformers make too much SQL: the limit is 1000000 characters"
	d := dialects()[1]
	where := func(count int) *flyql.Node {
		return mustParse(t, strings.TrimSuffix(strings.Repeat("a|float|float|float = 0 or ", count), " or "))
	}
	// A bare condition and `not has` write the chain two times.
	repeated := func(condition string, count int, want string) {
		t.Helper()
		query := strings.TrimSuffix(strings.Repeat(condition+" or ", count), " or ")
		_, err := d.where(mustParse(t, query), strings.Repeat("x", 2000))
		checkError(t, condition, err, want)
	}
	repeated("a|float|float = 0", 20, "")
	for _, form := range []string{"CHAIN", "not CHAIN", "CHAIN not has 'x'"} {
		condition := strings.Replace(form, "CHAIN", "a|float|float", 1)
		repeated(condition, 10, "")
		repeated(condition, 20, message)
		_, err := d.where(mustParse(t, strings.Replace(form, "CHAIN", "a|float|float|float", 1)), "")
		checkError(t, form, err, "more than 100 times")
	}
	sql, err := d.where(where(150), "")
	checkError(t, "150 conditions", err, "")
	if len(sql) > 1_000_000 {
		t.Errorf("150 conditions: %d bytes", len(sql))
	}
	_, err = d.where(where(250), "")
	checkError(t, "250 conditions", err, message)
	_, err = d.where(where(10), strings.Repeat("x", 2000))
	checkError(t, "a long identifier", err, message)
	checkError(t, "select", d.sel(strings.TrimSuffix(strings.Repeat("a|float|float|float, ", 250), ", ")), message)
}

func TestTransformerSQLLimitInJSONPaths(t *testing.T) {
	casts := strings.Repeat("|float", 6)
	for _, c := range []struct{ jsonType, query, want string }{
		// `!~` on a path of a JSON column writes the chain two times.
		{"JSON", "j.x" + casts + " ~ 'v'", ""},
		{"JSON", "j.x" + strings.Repeat("|float", 5) + " !~ 'v'", ""},
		{"JSON", "j.x" + casts + " !~ 'v'", "more than 100 times"},
		// A cast of a path of a JSON text column writes the path three times.
		{"jsonstring", "j." + strings.Repeat("x", 5000) + casts + " = 1", ""},
		{"jsonstring", "j." + strings.Repeat("x", 15_000) + casts + " = 1", "transformers make too much SQL"},
		{"jsonstring", "j.'" + strings.Repeat(`\'`, 5000) + "'" + casts + " = 1", "transformers make too much SQL"},
	} {
		columns := map[string]*clickhouse.Column{"j": clickhouse.NewColumn(clickhouse.ColumnDef{Name: "j", Type: c.jsonType})}
		_, err := clickhouse.ToSQLWhere(mustParse(t, c.query), columns)
		checkError(t, c.query, err, c.want)
	}
}

func TestNullInListOfBigInt(t *testing.T) {
	for input, want := range map[string][]literal.LiteralKind{
		"[]":       nil,
		"[1]":      {literal.Integer},
		"[null]":   {literal.Null},
		"[1,null]": {literal.Integer, literal.Null},
	} {
		var ids []*big.Int
		if err := json.Unmarshal([]byte(input), &ids); err != nil {
			t.Fatal(err)
		}
		root := mustParse(t, "a in $ids")
		checkError(t, input, flyql.BindParams(root, map[string]any{"ids": ids}), "")
		expr := firstLeaf(root)
		if !reflect.DeepEqual(expr.ValuesTypes, want) {
			t.Errorf("%s: types = %v", input, expr.ValuesTypes)
		}
		for i, kind := range expr.ValuesTypes {
			if (kind == literal.Null) != (expr.Values[i] == nil) {
				t.Errorf("%s: value %d = %v, type %s", input, i, expr.Values[i], kind)
			}
		}
		for _, d := range dialects() {
			_, err := d.where(root, "")
			if input == "[null]" || input == "[]" {
				checkError(t, d.name+" "+input, err, "")
			}
		}
	}
	root := mustParse(t, "a = $x")
	checkError(t, "scalar", flyql.BindParams(root, map[string]any{"x": (*big.Int)(nil)}), "")
	if expr := firstLeaf(root); expr.Value != nil || expr.ValueType != literal.Null {
		t.Errorf("scalar: %v %s", expr.Value, expr.ValueType)
	}
}

func TestListItemsInTemplates(t *testing.T) {
	const message = "too many items in list parameters: the limit is 100000"
	calls := 0
	modifiers := flyql.DefaultModifierRegistry()
	if err := modifiers.Register(flyql.Modifier{Name: "count", Raw: true, Apply: func(v any) (string, error) {
		calls++
		return strconv.Itoa(reflect.ValueOf(v).Len()), nil
	}}); err != nil {
		t.Fatal(err)
	}
	options := flyql.BindOptions{Interpolate: true, Modifiers: modifiers}
	values := map[string]any{"x": make([]int, 20_000)}
	uses := func(count int) string { return "'" + strings.Repeat("${x:count}", count) + "'" }
	bind := func(query string) error { return flyql.BindParamsWithOptions(mustParse(t, query), values, options) }
	checkError(t, "5 uses", bind("a = "+uses(5)), "")
	checkError(t, "4 uses and a list", bind("a = "+uses(4)+" or b in $x"), "")
	calls = 0
	checkError(t, "6 uses", bind("a = "+uses(6)), message)
	checkError(t, "a list and 5 uses", bind("a in $x or b = "+uses(5)), message)
	if calls != 9 {
		t.Errorf("%d calls of the modifier", calls)
	}
	cols, err := columns.Parse("a|f("+uses(6)+")", columns.Capabilities{Transformers: true})
	if err != nil {
		t.Fatal(err)
	}
	checkError(t, "columns", columns.BindParams(cols, values, options), message)
	// The limit is before the copy of the list.
	values["x"] = make([]int, 5_000_000)
	root := mustParse(t, "a = "+uses(1))
	if size := allocated(func() { _ = flyql.BindParamsWithOptions(root, values, options) }); size > 1<<20 {
		t.Errorf("a list above the limit: %d bytes allocated", size)
	}
}

type token string

func TestDefinedStringType(t *testing.T) {
	const message = "parameter values are too long: the limit is 10000000 characters"
	text := strings.Repeat("a", 1_000_000)
	for name, value := range map[string]any{"string": text, "token": token(text)} {
		for count, want := range map[int]string{10: "", 11: message} {
			query := strings.TrimSuffix(strings.Repeat("a|f($x) = 1 or ", count), " or ")
			checkError(t, name, flyql.BindParams(mustParse(t, query), map[string]any{"x": value}), want)
			chain := strings.TrimSuffix(strings.Repeat("a|f($x), ", count), ", ")
			cols, err := columns.Parse(chain, columns.Capabilities{Transformers: true})
			if err != nil {
				t.Fatal(err)
			}
			checkError(t, name+" in columns", columns.BindParams(cols, map[string]any{"x": value}, flyql.BindOptions{}), want)
		}
	}
}

func TestNamesThatDifferInCase(t *testing.T) {
	fields := map[string]any{
		"Name": map[string]any{"type": "string", "values": []any{"only"}},
		"name": map[string]any{"type": "string"},
	}
	source := map[string]any{"Name": fields["Name"], "name": fields["name"], "user": map[string]any{"type": "struct", "children": fields}}
	for _, step := range []string{"first", "reloaded"} {
		schema, err := flyql.FromPlainObject(source)
		if err != nil {
			t.Fatal(err)
		}
		for name, column := range schema.Columns() {
			source[name] = column.AsPlainObject()
		}
		for _, prefix := range []string{"", "user."} {
			for name, want := range map[string]int{"Name": 1, "name": 0, "NAME": 1} {
				for query, value := range map[string]any{" = $x": "z", " = 'z'": nil, " in $x": []string{"z"}, " in ['z']": nil} {
					root := mustParse(t, prefix+name+query)
					if value != nil {
						checkError(t, query, flyql.BindParams(root, map[string]any{"x": value}), "")
					}
					found := flyql.Diagnose(root, schema, nil)
					if len(found) != want || name == "NAME" && found[0].Code != flyql.CodeUnknownColumn {
						t.Errorf("%s: %s%s%s: %v", step, prefix, name, query, found)
					}
				}
			}
		}
	}
}

func TestMatcherReadsTheExactName(t *testing.T) {
	schema, err := flyql.FromPlainObject(map[string]any{
		"a":    map[string]any{"type": "string"},
		"user": map[string]any{"type": "struct", "children": map[string]any{"Name": map[string]any{"type": "string"}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	record := matcher.NewRecord(map[string]any{"a": "secret", "user": map[string]any{"Name": "public", "name": "secret"}})
	for _, query := range []string{"a = $x", "a in [$x]"} {
		for name, want := range map[string]string{"user.Name": "", "user.name": "unknown column: user.name"} {
			root := mustParse(t, query)
			checkError(t, query, flyql.BindParams(root, map[string]any{"x": flyql.ColumnRef{Name: name}}), "")
			evaluator := matcher.NewEvaluator()
			evaluator.Columns = schema
			got, err := evaluator.Evaluate(root, record)
			checkError(t, query+" "+name, err, want)
			if got {
				t.Errorf("%s %s: true", query, name)
			}
		}
	}
}

// Before the limit, the memory was quadratic in the length of the chain.
func TestLongChainIsRefused(t *testing.T) {
	_, err := flyql.Parse("a" + strings.Repeat("|lower", 4000) + " = 'x'")
	checkError(t, "4000 transformers", err, "maximum number of transformers exceeded (100)")
}

// A copy of the SQL at each `or` made the memory quadratic.
func TestLongConditionsAllocationIsLinear(t *testing.T) {
	for _, d := range dialects() {
		for _, operator := range []string{" or ", " and ", " or b = 1 and "} {
			bytes := map[int]uint64{}
			for _, count := range []int{60, 240} {
				query := strings.TrimSuffix(strings.Repeat("a = $x"+operator, count), operator)
				root := mustParse(t, strings.ReplaceAll(query, "b = 1", "a = 'b'"))
				checkError(t, query, flyql.BindParams(root, map[string]any{"x": strings.Repeat("A", 4096)}), "")
				bytes[count] = allocated(func() {
					if _, err := d.where(root, ""); err != nil {
						t.Error(err)
					}
				})
			}
			if bytes[240] > bytes[60]*6 {
				t.Errorf("%s,%s: %v bytes", d.name, operator, bytes)
			}
		}
	}
}
