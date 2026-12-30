package matcher

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v3"
)

func getTestDataDir() string {
	_, filename, _, _ := runtime.Caller(0)
	return filepath.Join(filepath.Dir(filename), "..", "..", "tests-data", "matcher")
}

type matcherTestFile struct {
	Version     string            `json:"version"`
	Description string            `json:"description"`
	TestSuite   string            `json:"test_suite"`
	Tests       []matcherTestCase `json:"tests"`
}

type matcherTestCase struct {
	Name                  string         `json:"name"`
	Query                 string         `json:"query"`
	Data                  map[string]any `json:"data"`
	Expected              bool           `json:"expected"`
	Columns               map[string]any `json:"columns,omitempty"`
	ExpectedErrorContains string         `json:"expected_error_contains,omitempty"`
}

func TestMatcherEvaluatesCorrectly(t *testing.T) {
	tests := []struct {
		name     string
		query    string
		data     map[string]any
		expected bool
	}{
		{"equals_string_match", "message=hello", map[string]any{"message": "hello"}, true},
		{"equals_string_no_match", "message=hello", map[string]any{"message": "hllo"}, false},
		{"not_equals_no_match", "message!=hello", map[string]any{"message": "hello"}, false},
		{"not_equals_match", "message!=hello", map[string]any{"message": "hellohello"}, true},
		{"regex_match", "message~hello", map[string]any{"message": "hello"}, true},
		{"regex_not_match", "message!~hello", map[string]any{"message": "hello"}, false},
		{"equals_int", "message=1", map[string]any{"message": 1}, true},
		{"quoted_string_vs_int_no_match", "message='1'", map[string]any{"message": 1}, false},
		{"quoted_string_vs_string_match", "message='1'", map[string]any{"message": "1"}, true},
		{"equals_float", "message=1.0", map[string]any{"message": 1.0}, true},
		{"double_quoted_string_vs_float", "message=\"1.0\"", map[string]any{"message": 1.0}, false},
		{"single_quoted_string_vs_float", "message='1.0'", map[string]any{"message": 1.0}, false},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			result, err := flyql.Parse(tc.query)
			if err != nil {
				t.Fatalf("parse error: %v", err)
			}

			evaluator := NewEvaluator()
			record := NewRecord(tc.data)
			got, err := evaluator.Evaluate(result.Root, record)
			if err != nil {
				t.Fatalf("evaluate error: %v", err)
			}

			if got != tc.expected {
				t.Errorf("query %q with data %v: got %v, want %v", tc.query, tc.data, got, tc.expected)
			}
		})
	}
}

func TestMatcherWithComplexQuery(t *testing.T) {
	query := "status=200 and message=hello"
	data := map[string]any{"status": 200, "message": "hello"}

	result, err := flyql.Parse(query)
	if err != nil {
		t.Fatalf("parse error: %v", err)
	}

	evaluator := NewEvaluator()
	record := NewRecord(data)
	got, evalErr := evaluator.Evaluate(result.Root, record)
	if evalErr != nil {
		t.Fatalf("evaluate error: %v", evalErr)
	}

	if !got {
		t.Errorf("expected true, got false")
	}
}

func TestMatcherWithOrOperator(t *testing.T) {
	query := "status=200 or status=404"
	data := map[string]any{"status": 404}

	result, err := flyql.Parse(query)
	if err != nil {
		t.Fatalf("parse error: %v", err)
	}

	evaluator := NewEvaluator()
	record := NewRecord(data)
	got, evalErr := evaluator.Evaluate(result.Root, record)
	if evalErr != nil {
		t.Fatalf("evaluate error: %v", evalErr)
	}

	if !got {
		t.Errorf("expected true, got false")
	}
}

func TestMatcherWithNestedJSON(t *testing.T) {
	query := "user.name=john"
	data := map[string]any{"user": map[string]any{"name": "john"}}

	result, err := flyql.Parse(query)
	if err != nil {
		t.Fatalf("parse error: %v", err)
	}

	evaluator := NewEvaluator()
	record := NewRecord(data)
	got, evalErr := evaluator.Evaluate(result.Root, record)
	if evalErr != nil {
		t.Fatalf("evaluate error: %v", evalErr)
	}

	if !got {
		t.Errorf("expected true, got false")
	}
}

func TestMatcherWithJSONString(t *testing.T) {
	query := "metadata.user.name=john"
	data := map[string]any{"metadata": `{"user": {"name": "john"}}`}

	result, err := flyql.Parse(query)
	if err != nil {
		t.Fatalf("parse error: %v", err)
	}

	evaluator := NewEvaluator()
	record := NewRecord(data)
	got, evalErr := evaluator.Evaluate(result.Root, record)
	if evalErr != nil {
		t.Fatalf("evaluate error: %v", evalErr)
	}

	if !got {
		t.Errorf("expected true, got false")
	}
}

func TestMatcherWithRegex(t *testing.T) {
	query := "message~^hello.*world$"
	data := map[string]any{"message": "hello beautiful world"}

	result, err := flyql.Parse(query)
	if err != nil {
		t.Fatalf("parse error: %v", err)
	}

	evaluator := NewEvaluator()
	record := NewRecord(data)
	got, evalErr := evaluator.Evaluate(result.Root, record)
	if evalErr != nil {
		t.Fatalf("evaluate error: %v", evalErr)
	}

	if !got {
		t.Errorf("expected true, got false")
	}
}

func TestMatcherWithComparisonOperators(t *testing.T) {
	query := "count>10 and price<=100.5"
	data := map[string]any{"count": 15, "price": 99.99}

	result, err := flyql.Parse(query)
	if err != nil {
		t.Fatalf("parse error: %v", err)
	}

	evaluator := NewEvaluator()
	record := NewRecord(data)
	got, evalErr := evaluator.Evaluate(result.Root, record)
	if evalErr != nil {
		t.Fatalf("evaluate error: %v", evalErr)
	}

	if !got {
		t.Errorf("expected true, got false")
	}
}

func TestMatchConvenienceFunction(t *testing.T) {
	result, err := Match("status=200", map[string]any{"status": 200})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !result {
		t.Errorf("expected true, got false")
	}

	result, err = Match("status=404", map[string]any{"status": 200})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result {
		t.Errorf("expected false, got true")
	}
}

func TestMatcherColumnToColumn(t *testing.T) {
	tests := []struct {
		name     string
		query    string
		data     map[string]any
		expected bool
	}{
		{"simple column match true", "field=other", map[string]any{"field": "hello", "other": "hello"}, true},
		{"simple column match false", "field=other", map[string]any{"field": "hello", "other": "world"}, false},
		{"column not equals true", "field!=other", map[string]any{"field": "hello", "other": "world"}, true},
		{"column not equals false", "field!=other", map[string]any{"field": "hello", "other": "hello"}, false},
		{"numeric column greater true", "count>threshold", map[string]any{"count": 10, "threshold": 5}, true},
		{"numeric column greater false", "count>threshold", map[string]any{"count": 3, "threshold": 5}, false},
		{"dot-path column ref true", "field=nested.value", map[string]any{"field": "x", "nested": map[string]any{"value": "x"}}, true},
		{"dot-path column ref false", "field=nested.value", map[string]any{"field": "x", "nested": map[string]any{"value": "y"}}, false},
		{"column ref not in data fallback true", "field=unknown", map[string]any{"field": "unknown"}, true},
		{"column ref not in data fallback false", "field=unknown", map[string]any{"field": "other"}, false},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			result, err := Match(tc.query, tc.data)
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if result != tc.expected {
				t.Errorf("query=%q: expected %v, got %v", tc.query, tc.expected, result)
			}
		})
	}
}

func TestMatcherFromDataFiles(t *testing.T) {
	files := []string{
		"truthy.json",
		"not.json",
		"in.json",
		"has.json",
		"transformers.json",
		"types.json",
		"regex.json",
		"like.json",
		"date_datetime.json",
		"values_allowlist.json",
		"missing_value_column.json",
	}

	for _, file := range files {
		data, err := os.ReadFile(filepath.Join(getTestDataDir(), file))
		if err != nil {
			t.Logf("skipping %s: %v", file, err)
			continue
		}

		var testFile matcherTestFile
		if err := json.Unmarshal(data, &testFile); err != nil {
			t.Fatalf("failed to parse %s: %v", file, err)
		}

		suiteName := filepath.Base(file)
		t.Run(suiteName, func(t *testing.T) {
			for _, tc := range testFile.Tests {
				t.Run(tc.Name, func(t *testing.T) {
					result, err := flyql.Parse(tc.Query)
					if err != nil {
						t.Fatalf("parse error for query %q: %v", tc.Query, err)
					}

					var schema *flyql.ColumnSchema
					if len(tc.Columns) > 0 {
						schema, err = flyql.FromPlainObject(tc.Columns)
						if err != nil {
							t.Fatalf("schema deserialization error for %q: %v", tc.Name, err)
						}
					}
					evaluator := NewEvaluatorWithSchema(nil, "UTC", schema)
					record := NewRecord(tc.Data)
					got, evalErr := evaluator.Evaluate(result.Root, record)

					if tc.ExpectedErrorContains != "" {
						if evalErr == nil {
							t.Fatalf("expected error containing %q, got none", tc.ExpectedErrorContains)
						}
						if !strings.Contains(evalErr.Error(), tc.ExpectedErrorContains) {
							t.Errorf("error %q does not contain %q", evalErr.Error(), tc.ExpectedErrorContains)
						}
						return
					}

					if evalErr != nil {
						t.Fatalf("evaluate error: %v", evalErr)
					}

					if got != tc.Expected {
						t.Errorf("query %q with data %v: got %v, want %v", tc.Query, tc.Data, got, tc.Expected)
					}
				})
			}
		})
	}
}
