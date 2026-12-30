package flyql_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v3"
	"github.com/iamtelescope/flyql/golang/v3/columns"
)

var templateOptions = flyql.BindOptions{Interpolate: true}

func templateBinds(t *testing.T) map[string]func(string, map[string]any) (any, error) {
	return map[string]func(string, map[string]any) (any, error){
		"filter": func(text string, params map[string]any) (any, error) {
			root := mustParse(t, "a = '"+text+"'")
			err := flyql.BindParamsWithOptions(root, params, templateOptions)
			return firstLeaf(root).Value, err
		},
		"columns": func(text string, params map[string]any) (any, error) {
			cols, err := columns.Parse("a|f('"+text+"')", columns.Capabilities{Transformers: true})
			if err != nil {
				t.Fatal(err)
			}
			err = columns.BindParams(cols, params, templateOptions)
			return cols[0].Transformers[0].Arguments[0], err
		},
	}
}

func TestTemplateLimits(t *testing.T) {
	emoji := strings.Repeat("😀", 100_000)
	for name, bind := range templateBinds(t) {
		t.Run(name, func(t *testing.T) {
			got, err := bind(strings.Repeat("${x}", 1000), map[string]any{"x": "ab"})
			if err != nil || got != strings.Repeat("ab", 1000) {
				t.Errorf("1000 references: error = %v", err)
			}
			_, err = bind(strings.Repeat("${x}", 1001), map[string]any{"x": ""})
			if err == nil || err.Error() != "too many template references: the limit is 1000" {
				t.Errorf("1001 references: error = %v", err)
			}
			// The limit is in code points, and it is not for the text of the query.
			got, err = bind("y"+strings.Repeat("${x}", 10), map[string]any{"x": emoji})
			if err != nil || got != "y"+strings.Repeat(emoji, 10) {
				t.Errorf("1000000 characters: error = %v", err)
			}
			_, err = bind(strings.Repeat("${x}", 10)+"${y}", map[string]any{"x": emoji, "y": "a"})
			if err == nil || err.Error() != "template values are too long: the limit is 1000000 characters" {
				t.Errorf("1000001 characters: error = %v", err)
			}
		})
	}
	// The limits are for the full query.
	condition := "a = '" + strings.Repeat("${x}", 251) + "'"
	root := mustParse(t, strings.Join([]string{condition, condition, condition, condition}, " or "))
	if err := flyql.BindParamsWithOptions(root, map[string]any{"x": ""}, templateOptions); err == nil {
		t.Error("1004 references in four conditions: want an error")
	}
}

func allocated(fn func()) uint64 {
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	fn()
	runtime.ReadMemStats(&after)
	return after.TotalAlloc - before.TotalAlloc
}

func TestTemplateAllocationIsLinear(t *testing.T) {
	for name, bind := range templateBinds(t) {
		// 1000 references of 1000 characters: a copy of the text for each
		// reference allocates 500 MB.
		got := allocated(func() {
			if _, err := bind(strings.Repeat("${x}", 1000), map[string]any{"x": strings.Repeat("a", 1000)}); err != nil {
				t.Fatal(err)
			}
		})
		if got > 32<<20 {
			t.Errorf("%s: allocated %d bytes for a text of 1000000", name, got)
		}
	}
}

// A value and an argument of a transformer accept the same names.
func TestOneRuleForTheNames(t *testing.T) {
	read := func(query string, get func(*flyql.Expression) any) string {
		res, err := flyql.Parse(query)
		var parseErr *flyql.ParseError
		if errors.As(err, &parseErr) {
			return fmt.Sprint("errno ", parseErr.Code)
		}
		if err != nil {
			return err.Error()
		}
		return fmt.Sprintf("%+v", get(firstLeaf(res.Root)))
	}
	names := []string{"x", "_x1", "X_9", "1", "12", "0", "00", "1a", "имя", "xé", "é1", "١", "1١", "x-y", "x.y", "", "ª", "x²", "名", "x\u200d"}
	for _, name := range names {
		for _, form := range []string{"$" + name, "${" + name + "}"} {
			value := read("a = "+form, func(e *flyql.Expression) any { return e.Value })
			argument := read("a|f("+form+") = 1", func(e *flyql.Expression) any { return e.Key.Transformers[0].Arguments[0] })
			if value != argument {
				t.Errorf("%s: value = %s, argument = %s", form, value, argument)
			}
		}
	}
	for query, position := range map[string]int{"a = $имя": 5, "a = $xя1": 6, "a = ${xя}": 7, "a in [$я]": 7} {
		_, err := flyql.Parse(query)
		var parseErr *flyql.ParseError
		if !errors.As(err, &parseErr) || parseErr.Code != 5 || parseErr.Range.Start != position {
			t.Errorf("%s: error = %+v, want errno 5 at %d", query, err, position)
		}
	}
}

func TestDiagnoseAfterTheBind(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "tests-data", "params", "diagnose.json"))
	if err != nil {
		t.Fatal(err)
	}
	var suite struct {
		Schema map[string]any
		Tests  []struct {
			ExpectedCodes [][]any `json:"expected_codes"`
		}
	}
	if err := json.Unmarshal(data, &suite); err != nil {
		t.Fatal(err)
	}
	for i, tc := range loadParamsCases(t, "diagnose") {
		t.Run(tc.Name, func(t *testing.T) {
			schema, err := flyql.FromPlainObject(suite.Schema)
			if err != nil {
				t.Fatal(err)
			}
			got := [][]any{}
			for _, d := range flyql.Diagnose(mustBind(t, tc.Input, tc.Params), schema, nil) {
				got = append(got, []any{d.Code, float64(d.Range.Start), float64(d.Range.End)})
			}
			if want := suite.Tests[i].ExpectedCodes; !reflect.DeepEqual(got, want) {
				t.Errorf("diagnostics = %v, want %v", got, want)
			}
		})
	}
}
