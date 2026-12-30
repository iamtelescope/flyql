package columns

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v3"
)

var allCapabilities = Capabilities{Transformers: true, Renderers: true}

func mustParse(t *testing.T, text string) []ParsedColumn {
	t.Helper()
	cols, err := Parse(text, allCapabilities)
	if err != nil {
		t.Fatalf("parse %q: %v", text, err)
	}
	return cols
}

func TestParserParameters(t *testing.T) {
	suite := loadTestSuite(t, "parameters.json")
	for _, tc := range suite.Tests {
		t.Run(tc.Name, func(t *testing.T) {
			cols, err := Parse(tc.Input, resolveCapabilities(tc, suite))
			if tc.ExpectedResult == "error" {
				parseErr, ok := err.(*ParserError)
				if !ok {
					t.Fatalf("error = %v, want a *ParserError", err)
				}
				if parseErr.Errno != tc.ExpectedError.Errno || !strings.Contains(parseErr.Message, tc.ExpectedError.MessageContains) {
					t.Errorf("error = %d %q, want %d %q", parseErr.Errno, parseErr.Message, tc.ExpectedError.Errno, tc.ExpectedError.MessageContains)
				}
				return
			}
			if err != nil || len(cols) != len(tc.ExpectedColumns) {
				t.Fatalf("columns = %+v (%v), want %d", cols, err, len(tc.ExpectedColumns))
			}
			for i, col := range cols {
				compareParsedColumn(t, i, col, tc.ExpectedColumns[i])
			}
		})
	}
}

func TestBindParams(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "tests-data", "params", "columns_bind.json"))
	if err != nil {
		t.Fatal(err)
	}
	var suite struct {
		Tests []struct {
			Name                  string           `json:"name"`
			Input                 string           `json:"input"`
			Params                map[string]any   `json:"params"`
			AllowUnused           bool             `json:"allow_unused"`
			Interpolate           bool             `json:"interpolate"`
			ExpectedResult        string           `json:"expected_result"`
			ExpectedErrorContains string           `json:"expected_error_contains"`
			ExpectedColumns       []expectedColumn `json:"expected_columns"`
		} `json:"tests"`
	}
	if err := json.Unmarshal(data, &suite); err != nil {
		t.Fatal(err)
	}
	if len(suite.Tests) == 0 {
		t.Fatal("the fixture has no cases")
	}
	for _, tc := range suite.Tests {
		t.Run(tc.Name, func(t *testing.T) {
			cols := mustParse(t, tc.Input)
			err := BindParams(cols, tc.Params, flyql.BindOptions{AllowUnused: tc.AllowUnused, Interpolate: tc.Interpolate})
			if tc.ExpectedResult == "error" {
				if err == nil || !strings.Contains(err.Error(), tc.ExpectedErrorContains) {
					t.Fatalf("error = %v, want %q", err, tc.ExpectedErrorContains)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			for i, col := range cols {
				compareParsedColumn(t, i, col, tc.ExpectedColumns[i])
			}
		})
	}
}

func TestParameters(t *testing.T) {
	cols := mustParse(t, "é|f($x, '${y}') as b|tag($1), c|f( ${z} )")
	ref := func(name, location string, start, end int) flyql.ParameterRef {
		return flyql.ParameterRef{Name: name, Positional: name == "1", Location: location, Range: &flyql.Range{Start: start, End: end}}
	}
	want := []flyql.ParameterRef{
		ref("x", "transformer_argument", 4, 6),
		ref("1", "renderer_argument", 25, 27),
		ref("z", "transformer_argument", 35, 39),
	}
	if got := Parameters(cols, flyql.ParametersOptions{}); !reflect.DeepEqual(got, want) {
		t.Errorf("parameters = %+v, want %+v", got, want)
	}
	got := Parameters(cols, flyql.ParametersOptions{Interpolate: true})
	if len(got) != 4 || !reflect.DeepEqual(got[1], ref("y", "template", 9, 13)) {
		t.Errorf("with templates = %+v", got)
	}
}

func TestSerializeRefusesAParameterNameThatIsNotCorrect(t *testing.T) {
	for _, param := range []*flyql.Parameter{{Name: "a-b"}, {Name: "a", Positional: true}, {Name: "{a}"}, nil} {
		cols := []ParsedColumn{{Name: "c", Transformers: []Transformer{{Name: "f", Arguments: []any{param}}}}}
		if text, err := Serialize(cols); err == nil {
			t.Errorf("%+v gives %q, want an error", param, text)
		}
	}
}
