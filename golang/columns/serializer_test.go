package columns

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v3"
)

type serializerStep struct {
	Name      string `json:"name"`
	Arguments []any  `json:"arguments"`
}

type serializerColumn struct {
	Name         string           `json:"name"`
	Segments     []string         `json:"segments"`
	Transformers []serializerStep `json:"transformers"`
	Alias        *string          `json:"alias"`
	Renderers    []serializerStep `json:"renderers"`
}

type serializerCase struct {
	Name                  string             `json:"name"`
	Columns               []serializerColumn `json:"columns"`
	ExpectedResult        string             `json:"expected_result"`
	ExpectedText          string             `json:"expected_text"`
	ExpectedErrorContains string             `json:"expected_error_contains"`
}

type serializerSuite struct {
	Tests []serializerCase `json:"tests"`
}

// fixtureArguments gives each JSON number its Go type: a number with no
// fraction and no exponent is an int, each other number is a float64.
func fixtureArguments(t *testing.T, raw []any) []any {
	t.Helper()
	out := make([]any, len(raw))
	for i, arg := range raw {
		if m, ok := arg.(map[string]any); ok {
			out[i] = &flyql.Parameter{Name: m["name"].(string), Positional: m["positional"].(bool)}
			continue
		}
		number, ok := arg.(json.Number)
		if !ok {
			out[i] = arg
			continue
		}
		if !strings.ContainsAny(number.String(), ".eE") {
			n, err := number.Int64()
			if err != nil {
				t.Fatalf("bad integer in fixture: %v", err)
			}
			out[i] = int(n)
			continue
		}
		f, err := number.Float64()
		if err != nil {
			t.Fatalf("bad number in fixture: %v", err)
		}
		out[i] = f
	}
	return out
}

func (c serializerColumn) build(t *testing.T) ParsedColumn {
	t.Helper()
	col := ParsedColumn{Name: c.Name, Segments: c.Segments, Alias: c.Alias}
	for _, tr := range c.Transformers {
		col.Transformers = append(col.Transformers, Transformer{Name: tr.Name, Arguments: fixtureArguments(t, tr.Arguments)})
	}
	for _, r := range c.Renderers {
		col.Renderers = append(col.Renderers, Renderer{Name: r.Name, Arguments: fixtureArguments(t, r.Arguments)})
	}
	return col
}

// columnsContent is what a round trip must keep: all of a column but the
// source text of its name and the source ranges.
func columnsContent(cols []ParsedColumn) []map[string]any {
	out := make([]map[string]any, len(cols))
	for i, col := range cols {
		alias := ""
		if col.Alias != nil {
			alias = *col.Alias
		}
		transformers := []any{}
		for _, tr := range col.Transformers {
			transformers = append(transformers, []any{tr.Name, append([]any{}, tr.Arguments...)})
		}
		renderers := []any{}
		for _, r := range col.Renderers {
			renderers = append(renderers, []any{r.Name, append([]any{}, r.Arguments...)})
		}
		out[i] = map[string]any{
			"segments":     append([]string{}, col.Segments...),
			"transformers": transformers,
			"alias":        alias,
			"renderers":    renderers,
		}
	}
	return out
}

func TestSerializeFromSharedData(t *testing.T) {
	_, file, _, _ := runtime.Caller(0)
	path := filepath.Join(filepath.Dir(file), "..", "..", "tests-data", "columns", "serializer.json")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("failed to read fixture: %v", err)
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	var suite serializerSuite
	if err := decoder.Decode(&suite); err != nil {
		t.Fatalf("failed to parse fixture: %v", err)
	}
	if len(suite.Tests) == 0 {
		t.Fatal("fixture has no tests")
	}
	caps := Capabilities{Transformers: true, Renderers: true}

	for _, tc := range suite.Tests {
		t.Run(tc.Name, func(t *testing.T) {
			cols := make([]ParsedColumn, len(tc.Columns))
			for i, c := range tc.Columns {
				cols[i] = c.build(t)
			}
			text, err := Serialize(cols)
			if tc.ExpectedResult == "error" {
				if err == nil {
					t.Fatalf("expected an error, got %q", text)
				}
				if !strings.Contains(err.Error(), tc.ExpectedErrorContains) {
					t.Fatalf("error %q does not contain %q", err.Error(), tc.ExpectedErrorContains)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if text != tc.ExpectedText {
				t.Fatalf("got  %q\nwant %q", text, tc.ExpectedText)
			}
			if text == "" {
				return
			}
			parsed, err := Parse(text, caps)
			if err != nil {
				t.Fatalf("the text %q does not parse: %v", text, err)
			}
			if len(parsed) != len(cols) {
				t.Fatalf("the text %q gives %d columns, want %d", text, len(parsed), len(cols))
			}
			for i := range cols {
				if len(cols[i].Segments) == 0 {
					cols[i].Segments = parsed[i].Segments
				}
			}
			if got, want := columnsContent(parsed), columnsContent(cols); !reflect.DeepEqual(got, want) {
				t.Fatalf("the text %q parses to\n %v\nwant\n %v", text, got, want)
			}
		})
	}
}

// TestSerializeRoundTripOnParserData does the round trip on each input of
// the parser test data: parse(serialize(parse(x))) equals parse(x).
func TestSerializeRoundTripOnParserData(t *testing.T) {
	count := 0
	for _, filename := range []string{"basic.json", "transformers.json", "renderers.json", "errors.json", "renderers_errors.json", "parameters.json"} {
		suite := loadTestSuite(t, filename)
		for _, tc := range suite.Tests {
			caps := resolveCapabilities(tc, suite)
			first, err := Parse(tc.Input, caps)
			if err != nil {
				continue
			}
			count++
			text, err := Serialize(first)
			if err != nil {
				t.Errorf("%s/%s: serialize %q: %v", filename, tc.Name, tc.Input, err)
				continue
			}
			second, err := Parse(text, caps)
			if err != nil {
				t.Errorf("%s/%s: %q gives %q, which does not parse: %v", filename, tc.Name, tc.Input, text, err)
				continue
			}
			want, _ := json.Marshal(first)
			got, _ := json.Marshal(second)
			if !bytes.Equal(got, want) {
				t.Errorf("%s/%s: %q gives %q\n got  %s\n want %s", filename, tc.Name, tc.Input, text, got, want)
			}
			again, err := Serialize(second)
			if err != nil || again != text {
				t.Errorf("%s/%s: second serialize gives %q (%v), want %q", filename, tc.Name, again, err, text)
			}
		}
	}
	if count < 20 {
		t.Fatalf("round trip ran on %d inputs only", count)
	}
}
