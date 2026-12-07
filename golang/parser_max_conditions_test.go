package flyql

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type maxConditionsParserConfig struct {
	MaxConditions int `json:"max_conditions"`
}

type maxConditionsTestCase struct {
	Name           string                     `json:"name"`
	Count          int                        `json:"count"`
	Separator      string                     `json:"separator,omitempty"`
	LiteralQuery   string                     `json:"literal_query,omitempty"`
	ParserConfig   *maxConditionsParserConfig `json:"parser_config,omitempty"`
	ExpectedResult string                     `json:"expected_result"`
	ExpectedError  *maxDepthExpectedError     `json:"expected_error,omitempty"`
}

type maxConditionsTestFile struct {
	Tests []maxConditionsTestCase `json:"tests"`
}

func buildFlatQuery(count int, separator string) string {
	if separator == "" {
		separator = " or "
	}
	return strings.TrimSuffix(strings.Repeat("a=1"+separator, count), separator)
}

func TestParserMaxConditionsFixture(t *testing.T) {
	path := filepath.Join(getTestDataDir(), "parser", "max_conditions.json")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("failed to read %s: %v", path, err)
	}

	var tf maxConditionsTestFile
	if err := json.Unmarshal(data, &tf); err != nil {
		t.Fatalf("failed to parse %s: %v", path, err)
	}

	for _, tc := range tf.Tests {
		t.Run(tc.Name, func(t *testing.T) {
			query := tc.LiteralQuery
			if query == "" {
				query = buildFlatQuery(tc.Count, tc.Separator)
			}

			parser := NewParser()
			if tc.ParserConfig != nil {
				parser.MaxConditions = tc.ParserConfig.MaxConditions
			}

			err := parser.Parse(query)

			if tc.ExpectedResult != "error" {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				if parser.Root == nil {
					t.Fatalf("expected non-nil Root")
				}
				return
			}
			if err == nil {
				t.Fatalf("expected error, got nil")
			}
			parseErr, ok := err.(*ParseError)
			if !ok {
				t.Fatalf("expected *ParseError, got %T", err)
			}
			if tc.ExpectedError == nil {
				return
			}
			if tc.ExpectedError.Errno != 0 && parseErr.Code != tc.ExpectedError.Errno {
				t.Errorf("errno mismatch: got %d, want %d", parseErr.Code, tc.ExpectedError.Errno)
			}
			if tc.ExpectedError.MessageEquals != "" && parseErr.Message != tc.ExpectedError.MessageEquals {
				t.Errorf("message mismatch: got %q, want %q", parseErr.Message, tc.ExpectedError.MessageEquals)
			}
		})
	}
}

func TestParserReuseAfterMaxConditionsError(t *testing.T) {
	parser := NewParser()
	parser.MaxConditions = 2
	if err := parser.Parse(buildFlatQuery(3, "")); err == nil {
		t.Fatalf("expected error")
	}
	if err := parser.Parse(buildFlatQuery(2, "")); err != nil {
		t.Fatalf("unexpected error on reuse: %v", err)
	}
}

func TestSyntaxErrorTakesPrecedenceOverConditionLimit(t *testing.T) {
	parser := NewParser()
	parser.MaxConditions = 1
	err := parser.Parse("a== or b=1 or c=1")
	parseErr, ok := err.(*ParseError)
	if !ok {
		t.Fatalf("expected *ParseError, got %T", err)
	}
	if parseErr.Code == errMaxConditionsExceeded {
		t.Errorf("expected a syntax error, got errno %d", parseErr.Code)
	}
}
