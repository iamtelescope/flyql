package columns

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v3"
)

func TestMaxTransformersFixture(t *testing.T) {
	data, err := os.ReadFile(filepath.Join("..", "..", "tests-data", "core", "parser", "max_transformers.json"))
	if err != nil {
		t.Fatal(err)
	}
	var fixture struct {
		Tests []struct {
			Name            string `json:"name"`
			Count           int    `json:"count"`
			MaxTransformers int    `json:"max_transformers"`
			Exceeded        int    `json:"exceeded"`
		} `json:"tests"`
	}
	if err := json.Unmarshal(data, &fixture); err != nil {
		t.Fatal(err)
	}
	if len(fixture.Tests) == 0 {
		t.Fatal("no tests")
	}
	for _, tc := range fixture.Tests {
		t.Run(tc.Name, func(t *testing.T) {
			chain := "a" + strings.Repeat("|f", tc.Count)
			filter := "b = 1 or " + chain + " = 1"
			options := flyql.Capabilities{MaxTransformers: tc.MaxTransformers}
			for i, run := range []func() error{
				func() error { return flyql.NewParser(options).Parse(filter) },
				func() error { return flyql.NewParser().Parse(filter, options) },
				func() error { _, err := flyql.Parse(filter, options); return err },
			} {
				err := run()
				if tc.Exceeded == 0 {
					if err != nil {
						t.Errorf("filter %d: %v", i, err)
					}
					continue
				}
				var parseErr *flyql.ParseError
				if !errors.As(err, &parseErr) {
					t.Fatalf("filter %d: error %v", i, err)
				}
				want := flyql.Range{Start: 11 + 2*tc.Exceeded, End: 9 + len(chain)}
				if parseErr.Code != 81 || parseErr.Range != want || parseErr.Message != fmt.Sprintf("maximum number of transformers exceeded (%d)", tc.Exceeded) {
					t.Errorf("filter %d: %d %v %s", i, parseErr.Code, parseErr.Range, parseErr.Message)
				}
			}
			for _, text := range []string{"b, " + chain + ", c", "b, " + chain, "b, " + chain + " as c"} {
				_, err := Parse(text, Capabilities{Transformers: true, MaxTransformers: tc.MaxTransformers})
				if tc.Exceeded == 0 {
					if err != nil {
						t.Errorf("columns: %v", err)
					}
					continue
				}
				var parseErr *ParserError
				if !errors.As(err, &parseErr) {
					t.Fatalf("columns: error %v", err)
				}
				start := 5 + 2*tc.Exceeded
				if parseErr.Errno != 22 || parseErr.Range != (flyql.Range{Start: start, End: start + 1}) {
					t.Errorf("columns: %d %v %s", parseErr.Errno, parseErr.Range, parseErr.Message)
				}
			}
		})
	}
}
