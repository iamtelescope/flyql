package columns

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v2"
)

func testDataPath(filename string) string {
	_, file, _, _ := runtime.Caller(0)
	return filepath.Join(filepath.Dir(file), "..", "..", "tests-data", "columns", "parser", filename)
}

type expectedTransformer struct {
	Name      string `json:"name"`
	Arguments []any  `json:"arguments"`
}

type expectedRenderer struct {
	Name      string `json:"name"`
	Arguments []any  `json:"arguments"`
}

type expectedColumn struct {
	Name         string                `json:"name"`
	Transformers []expectedTransformer `json:"transformers"`
	Alias        *string               `json:"alias"`
	Segments     []string              `json:"segments"`
	IsSegmented  bool                  `json:"is_segmented"`
	DisplayName  string                `json:"display_name"`
	Renderers    []expectedRenderer    `json:"renderers,omitempty"`
}

type expectedError struct {
	Errno           int    `json:"errno"`
	MessageContains string `json:"message_contains"`
}

type testCapabilities struct {
	Transformers *bool `json:"transformers,omitempty"`
	Renderers    *bool `json:"renderers,omitempty"`
}

type testCase struct {
	Name            string            `json:"name"`
	Input           string            `json:"input"`
	ExpectedResult  string            `json:"expected_result"`
	ExpectedColumns []expectedColumn  `json:"expected_columns"`
	ExpectedError   *expectedError    `json:"expected_error"`
	Capabilities    *testCapabilities `json:"capabilities,omitempty"`
}

type testSuite struct {
	Tests               []testCase        `json:"tests"`
	DefaultCapabilities *testCapabilities `json:"default_capabilities,omitempty"`
}

func resolveCapabilities(tc testCase, suite testSuite) Capabilities {
	caps := Capabilities{}
	src := tc.Capabilities
	if src == nil {
		src = suite.DefaultCapabilities
	}
	if src != nil {
		if src.Transformers != nil {
			caps.Transformers = *src.Transformers
		}
		if src.Renderers != nil {
			caps.Renderers = *src.Renderers
		}
	}
	return caps
}

func loadTestSuite(t *testing.T, filename string) testSuite {
	t.Helper()
	path := testDataPath(filename)
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("failed to read test data %s: %v", path, err)
	}
	var suite testSuite
	if err := json.Unmarshal(data, &suite); err != nil {
		t.Fatalf("failed to parse test data %s: %v", path, err)
	}
	return suite
}

// normalizeForComparison serializes a value to JSON for comparison,
// handling int vs float64 differences.
func normalizeForComparison(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("failed to marshal for comparison: %v", err)
	}
	return string(b)
}

func compareParsedColumn(t *testing.T, idx int, got ParsedColumn, want expectedColumn) {
	t.Helper()

	if got.Name != want.Name {
		t.Errorf("column[%d].Name = %q, want %q", idx, got.Name, want.Name)
	}

	if got.IsSegmented != want.IsSegmented {
		t.Errorf("column[%d].IsSegmented = %v, want %v", idx, got.IsSegmented, want.IsSegmented)
	}

	if got.DisplayName != want.DisplayName {
		t.Errorf("column[%d].DisplayName = %q, want %q", idx, got.DisplayName, want.DisplayName)
	}

	// Compare alias
	if want.Alias == nil {
		if got.Alias != nil {
			t.Errorf("column[%d].Alias = %q, want nil", idx, *got.Alias)
		}
	} else {
		if got.Alias == nil {
			t.Errorf("column[%d].Alias = nil, want %q", idx, *want.Alias)
		} else if *got.Alias != *want.Alias {
			t.Errorf("column[%d].Alias = %q, want %q", idx, *got.Alias, *want.Alias)
		}
	}

	// Compare segments via JSON
	gotSegJSON := normalizeForComparison(t, got.Segments)
	wantSegJSON := normalizeForComparison(t, want.Segments)
	if gotSegJSON != wantSegJSON {
		t.Errorf("column[%d].Segments = %s, want %s", idx, gotSegJSON, wantSegJSON)
	}

	// Compare transformers via JSON to handle int/float64 differences
	gotTrJSON := normalizeForComparison(t, got.Transformers)
	wantTrJSON := normalizeForComparison(t, want.Transformers)
	if gotTrJSON != wantTrJSON {
		t.Errorf("column[%d].Transformers = %s, want %s", idx, gotTrJSON, wantTrJSON)
	}

	// Compare renderers via JSON (only when the fixture declares renderers)
	if len(want.Renderers) > 0 || len(got.Renderers) > 0 {
		wantR := want.Renderers
		if wantR == nil {
			wantR = []expectedRenderer{}
		}
		gotR := got.Renderers
		if gotR == nil {
			gotR = []Renderer{}
		}
		gotRJSON := normalizeForComparison(t, gotR)
		wantRJSON := normalizeForComparison(t, wantR)
		if gotRJSON != wantRJSON {
			t.Errorf("column[%d].Renderers = %s, want %s", idx, gotRJSON, wantRJSON)
		}
	}
}

func TestBasic(t *testing.T) {
	suite := loadTestSuite(t, "basic.json")

	for _, tc := range suite.Tests {
		t.Run(tc.Name, func(t *testing.T) {
			caps := resolveCapabilities(tc, suite)
			columns, err := Parse(tc.Input, caps)
			if tc.ExpectedResult == "success" {
				if err != nil {
					t.Fatalf("Parse(%q) returned error: %v", tc.Input, err)
				}
				if len(columns) != len(tc.ExpectedColumns) {
					t.Fatalf("Parse(%q) returned %d columns, want %d", tc.Input, len(columns), len(tc.ExpectedColumns))
				}
				for i, col := range columns {
					compareParsedColumn(t, i, col, tc.ExpectedColumns[i])
				}
			} else {
				if err == nil {
					t.Fatalf("Parse(%q) expected error, got nil", tc.Input)
				}
			}
		})
	}
}

func TestTransformers(t *testing.T) {
	suite := loadTestSuite(t, "transformers.json")

	for _, tc := range suite.Tests {
		t.Run(tc.Name, func(t *testing.T) {
			caps := resolveCapabilities(tc, suite)
			columns, err := Parse(tc.Input, caps)
			if tc.ExpectedResult == "success" {
				if err != nil {
					t.Fatalf("Parse(%q) returned error: %v", tc.Input, err)
				}
				if len(columns) != len(tc.ExpectedColumns) {
					t.Fatalf("Parse(%q) returned %d columns, want %d", tc.Input, len(columns), len(tc.ExpectedColumns))
				}
				for i, col := range columns {
					compareParsedColumn(t, i, col, tc.ExpectedColumns[i])
				}
			} else {
				if err == nil {
					t.Fatalf("Parse(%q) expected error, got nil", tc.Input)
				}
			}
		})
	}
}

func TestErrors(t *testing.T) {
	suite := loadTestSuite(t, "errors.json")

	for _, tc := range suite.Tests {
		t.Run(tc.Name, func(t *testing.T) {
			caps := resolveCapabilities(tc, suite)
			_, err := Parse(tc.Input, caps)
			if err == nil {
				t.Fatalf("Parse(%q) expected error, got nil", tc.Input)
			}

			parserErr, ok := err.(*ParserError)
			if !ok {
				t.Fatalf("Parse(%q) error is not *ParserError: %T", tc.Input, err)
			}

			if tc.ExpectedError != nil {
				if parserErr.Errno != tc.ExpectedError.Errno {
					t.Errorf("Parse(%q) errno = %d, want %d", tc.Input, parserErr.Errno, tc.ExpectedError.Errno)
				}
				if tc.ExpectedError.MessageContains != "" {
					if !strings.Contains(parserErr.Message, tc.ExpectedError.MessageContains) {
						t.Errorf("Parse(%q) error message %q does not contain %q", tc.Input, parserErr.Message, tc.ExpectedError.MessageContains)
					}
				}
			}
		})
	}
}

func TestRenderers(t *testing.T) {
	suite := loadTestSuite(t, "renderers.json")

	for _, tc := range suite.Tests {
		t.Run(tc.Name, func(t *testing.T) {
			caps := resolveCapabilities(tc, suite)
			columns, err := Parse(tc.Input, caps)
			if tc.ExpectedResult == "success" {
				if err != nil {
					t.Fatalf("Parse(%q) returned error: %v", tc.Input, err)
				}
				if len(columns) != len(tc.ExpectedColumns) {
					t.Fatalf("Parse(%q) returned %d columns, want %d", tc.Input, len(columns), len(tc.ExpectedColumns))
				}
				for i, col := range columns {
					compareParsedColumn(t, i, col, tc.ExpectedColumns[i])
				}
			} else {
				if err == nil {
					t.Fatalf("Parse(%q) expected error, got nil", tc.Input)
				}
			}
		})
	}
}

func TestRenderersErrors(t *testing.T) {
	suite := loadTestSuite(t, "renderers_errors.json")

	for _, tc := range suite.Tests {
		t.Run(tc.Name, func(t *testing.T) {
			caps := resolveCapabilities(tc, suite)
			_, err := Parse(tc.Input, caps)
			if err == nil {
				t.Fatalf("Parse(%q) expected error, got nil", tc.Input)
			}

			parserErr, ok := err.(*ParserError)
			if !ok {
				t.Fatalf("Parse(%q) error is not *ParserError: %T", tc.Input, err)
			}

			if tc.ExpectedError != nil {
				if parserErr.Errno != tc.ExpectedError.Errno {
					t.Errorf("Parse(%q) errno = %d, want %d", tc.Input, parserErr.Errno, tc.ExpectedError.Errno)
				}
				if tc.ExpectedError.MessageContains != "" {
					if !strings.Contains(parserErr.Message, tc.ExpectedError.MessageContains) {
						t.Errorf("Parse(%q) error message %q does not contain %q", tc.Input, parserErr.Message, tc.ExpectedError.MessageContains)
					}
				}
			}
		})
	}
}

func TestJSONSerialization(t *testing.T) {
	// Test that empty transformers serialize as [] not null
	columns, err := Parse("message", Capabilities{})
	if err != nil {
		t.Fatalf("Parse failed: %v", err)
	}

	data, err := json.Marshal(columns)
	if err != nil {
		t.Fatalf("Marshal failed: %v", err)
	}

	jsonStr := string(data)
	if strings.Contains(jsonStr, `"transformers":null`) {
		t.Error("transformers serialized as null instead of []")
	}
	if strings.Contains(jsonStr, `"arguments":null`) {
		t.Error("arguments serialized as null instead of []")
	}
	if !strings.Contains(jsonStr, `"alias":null`) {
		t.Error("alias should be null when not set")
	}
}

func TestParseToJSON(t *testing.T) {
	data, err := ParseToJSON("message|upper as MSG", Capabilities{Transformers: true})
	if err != nil {
		t.Fatalf("ParseToJSON failed: %v", err)
	}

	var columns []ParsedColumn
	if err := json.Unmarshal(data, &columns); err != nil {
		t.Fatalf("Unmarshal failed: %v", err)
	}

	if len(columns) != 1 {
		t.Fatalf("expected 1 column, got %d", len(columns))
	}
	if columns[0].Name != "message" {
		t.Errorf("Name = %q, want %q", columns[0].Name, "message")
	}
	if columns[0].Alias == nil || *columns[0].Alias != "MSG" {
		t.Error("Alias should be 'MSG'")
	}
	if columns[0].DisplayName != "MSG" {
		t.Errorf("DisplayName = %q, want %q", columns[0].DisplayName, "MSG")
	}
}

func TestRangeTracking(t *testing.T) {
	t.Run("single column", func(t *testing.T) {
		result, err := Parse("level", Capabilities{Transformers: true})
		if err != nil {
			t.Fatal(err)
		}
		if result[0].NameRange != (flyql.Range{Start: 0, End: 5}) {
			t.Errorf("NameRange = %v, want {0, 5}", result[0].NameRange)
		}
	})

	t.Run("multiple columns", func(t *testing.T) {
		result, err := Parse("level, service", Capabilities{Transformers: true})
		if err != nil {
			t.Fatal(err)
		}
		if result[0].NameRange != (flyql.Range{Start: 0, End: 5}) {
			t.Errorf("NameRange[0] = %v, want {0, 5}", result[0].NameRange)
		}
		if result[1].NameRange != (flyql.Range{Start: 7, End: 14}) {
			t.Errorf("NameRange[1] = %v, want {7, 14}", result[1].NameRange)
		}
	})

	t.Run("column with transformer", func(t *testing.T) {
		result, err := Parse("level|upper", Capabilities{Transformers: true})
		if err != nil {
			t.Fatal(err)
		}
		if result[0].NameRange != (flyql.Range{Start: 0, End: 5}) {
			t.Errorf("NameRange = %v, want {0, 5}", result[0].NameRange)
		}
		if len(result[0].TransformerRanges) != 1 {
			t.Fatalf("TransformerRanges length = %d, want 1", len(result[0].TransformerRanges))
		}
		if result[0].TransformerRanges[0].NameRange != (flyql.Range{Start: 6, End: 11}) {
			t.Errorf("TransformerRanges[0].NameRange = %v, want {6, 11}", result[0].TransformerRanges[0].NameRange)
		}
	})

	t.Run("chained transformers", func(t *testing.T) {
		result, err := Parse("level|upper|len", Capabilities{Transformers: true})
		if err != nil {
			t.Fatal(err)
		}
		if len(result[0].TransformerRanges) != 2 {
			t.Fatalf("TransformerRanges length = %d, want 2", len(result[0].TransformerRanges))
		}
		if result[0].TransformerRanges[0].NameRange != (flyql.Range{Start: 6, End: 11}) {
			t.Errorf("TransformerRanges[0].NameRange = %v, want {6, 11}", result[0].TransformerRanges[0].NameRange)
		}
		if result[0].TransformerRanges[1].NameRange != (flyql.Range{Start: 12, End: 15}) {
			t.Errorf("TransformerRanges[1].NameRange = %v, want {12, 15}", result[0].TransformerRanges[1].NameRange)
		}
	})

	t.Run("column with alias", func(t *testing.T) {
		result, err := Parse("level as lvl", Capabilities{Transformers: true})
		if err != nil {
			t.Fatal(err)
		}
		if result[0].NameRange != (flyql.Range{Start: 0, End: 5}) {
			t.Errorf("NameRange = %v, want {0, 5}", result[0].NameRange)
		}
	})
}

// The columns parser must keep each non-ASCII character as it is. Positions
// and ranges are code point offsets, the same unit as the query parser.
func TestParseKeepsNonASCIICharacters(t *testing.T) {
	caps := Capabilities{Transformers: true, Renderers: true}

	t.Run("column name and segments", func(t *testing.T) {
		cols, err := Parse("ключ.значение", caps)
		if err != nil {
			t.Fatalf("Parse failed: %v", err)
		}
		if len(cols) != 1 || cols[0].Name != "ключ.значение" {
			t.Fatalf("columns = %+v", cols)
		}
		if len(cols[0].Segments) != 2 || cols[0].Segments[0] != "ключ" || cols[0].Segments[1] != "значение" {
			t.Errorf("segments = %q, want [ключ, значение]", cols[0].Segments)
		}
		if got := cols[0].NameRange; got.Start != 0 || got.End != 13 {
			t.Errorf("name range = %+v, want 0..13 (code points)", got)
		}
	})

	t.Run("quoted segment", func(t *testing.T) {
		cols, err := Parse("msg.'é'", caps)
		if err != nil {
			t.Fatalf("Parse failed: %v", err)
		}
		if len(cols[0].Segments) != 2 || cols[0].Segments[1] != "é" {
			t.Errorf("segments = %q, want [msg, é]", cols[0].Segments)
		}
	})

	t.Run("alias", func(t *testing.T) {
		cols, err := Parse("message as имя", caps)
		if err != nil {
			t.Fatalf("Parse failed: %v", err)
		}
		if cols[0].Alias == nil || *cols[0].Alias != "имя" {
			t.Errorf("alias = %v, want имя", cols[0].Alias)
		}
	})

	t.Run("transformer arguments and ranges", func(t *testing.T) {
		cols, err := Parse(`message|split("é😀")|split(é), count`, caps)
		if err != nil {
			t.Fatalf("Parse failed: %v", err)
		}
		if len(cols) != 2 || cols[1].Name != "count" {
			t.Fatalf("columns = %+v", cols)
		}
		trs := cols[0].Transformers
		if len(trs) != 2 || len(trs[0].Arguments) != 1 || trs[0].Arguments[0] != "é😀" {
			t.Fatalf("transformers = %+v, want split(é😀) first", trs)
		}
		if len(trs[1].Arguments) != 1 || trs[1].Arguments[0] != "é" {
			t.Errorf("unquoted argument = %q, want [é]", trs[1].Arguments)
		}
		// message|split("é😀")|split(é), count
		// 0123456789...   the quoted argument is at code points 14..18.
		ranges := cols[0].TransformerRanges
		if got := ranges[0].ArgumentRanges[0]; got.Start != 14 || got.End != 18 {
			t.Errorf("quoted argument range = %+v, want 14..18 (code points)", got)
		}
		if got := ranges[1].NameRange; got.Start != 20 || got.End != 25 {
			t.Errorf("second transformer name range = %+v, want 20..25 (code points)", got)
		}
		if got := ranges[1].ArgumentRanges[0]; got.Start != 26 || got.End != 27 {
			t.Errorf("unquoted argument range = %+v, want 26..27 (code points)", got)
		}
		if got := cols[1].NameRange; got.Start != 30 || got.End != 35 {
			t.Errorf("second column name range = %+v, want 30..35 (code points)", got)
		}
	})

	t.Run("renderer argument", func(t *testing.T) {
		cols, err := Parse(`message as m|tag("é")`, caps)
		if err != nil {
			t.Fatalf("Parse failed: %v", err)
		}
		if len(cols[0].Renderers) != 1 || cols[0].Renderers[0].Arguments[0] != "é" {
			t.Errorf("renderers = %+v, want tag(é)", cols[0].Renderers)
		}
	})

	t.Run("error position", func(t *testing.T) {
		_, err := Parse("ключ, a b c", caps)
		if err == nil {
			t.Fatal("expected an error")
		}
		if !strings.Contains(err.Error(), "at pos 8]") {
			t.Errorf("error = %q, want position 8 (code points)", err.Error())
		}
	})
}

// allocatedBytes returns the number of bytes that fn allocates.
func allocatedBytes(fn func()) uint64 {
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	fn()
	runtime.ReadMemStats(&after)
	return after.TotalAlloc - before.TotalAlloc
}

// The parser must not copy the accumulated token on each character. With
// per-character string concatenation, a token of n bytes allocates
// approximately n*n/2 bytes (20 GB for the 200,000-byte tokens below).
func TestParseLongTokenAllocationIsLinear(t *testing.T) {
	const size = 200_000
	const maxAllocated = 256 << 20
	long := strings.Repeat("a", size)
	caps := Capabilities{Transformers: true, Renderers: true}

	tests := []struct {
		name string
		text string
	}{
		{"column name", long},
		{"nested column name", "a." + long},
		{"alias", "message as " + long},
		{"alias with spaces", "message as " + strings.Repeat("a ", size/2) + "a"},
		{"transformer name", "message|" + long},
		{"unquoted transformer argument", "message|split(" + long + ")"},
		{"double quoted transformer argument", `message|split("` + long + `")`},
		{"single quoted transformer argument", "message|split('" + long + "')"},
		{"renderer name", "message as m|" + long},
		{"unquoted renderer argument", "message as m|tag(" + long + ")"},
		{"double quoted renderer argument", `message as m|tag("` + long + `")`},
		{"single quoted renderer argument", "message as m|tag('" + long + "')"},
		{"many columns", strings.Repeat("abc, ", size/5) + "abc"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			allocated := allocatedBytes(func() {
				// Some of the inputs are invalid. Only the cost is tested.
				_, _ = Parse(tt.text, caps)
			})
			if allocated > maxAllocated {
				t.Errorf("Parse allocated %d bytes for a %d-byte input, want at most %d", allocated, len(tt.text), maxAllocated)
			}
		})
	}
}

// The builders must give the same text as the string concatenation that they
// replaced, for each token kind.
func TestParseTokenTextIsKept(t *testing.T) {
	long := strings.Repeat("ab", 20_000)
	caps := Capabilities{Transformers: true, Renderers: true}

	cols, err := Parse(`msg.`+long+`|upper|split("x y", 7, z) as my alias |tag('r1')|href(u), count`, caps)
	if err != nil {
		t.Fatalf("Parse failed: %v", err)
	}
	if len(cols) != 2 {
		t.Fatalf("got %d columns, want 2", len(cols))
	}
	first := cols[0]
	if first.Name != "msg."+long {
		t.Errorf("name has %d bytes, want %d", len(first.Name), len(long)+4)
	}
	if first.Alias == nil || *first.Alias != "my alias" {
		t.Errorf("alias = %v, want \"my alias\"", first.Alias)
	}
	if len(first.Transformers) != 2 || first.Transformers[0].Name != "upper" || first.Transformers[1].Name != "split" {
		t.Fatalf("transformers = %+v", first.Transformers)
	}
	args := first.Transformers[1].Arguments
	if len(args) != 3 || args[0] != "x y" || args[1] != 7 || args[2] != "z" {
		t.Errorf("transformer arguments = %#v, want [\"x y\", 7, \"z\"]", args)
	}
	if len(first.Renderers) != 2 || first.Renderers[0].Name != "tag" || first.Renderers[1].Name != "href" {
		t.Fatalf("renderers = %+v", first.Renderers)
	}
	if got := first.Renderers[0].Arguments; len(got) != 1 || got[0] != "r1" {
		t.Errorf("renderer arguments = %#v, want [\"r1\"]", got)
	}
	if cols[1].Name != "count" || cols[1].Alias != nil {
		t.Errorf("second column = %+v, want count with no alias", cols[1])
	}
}
