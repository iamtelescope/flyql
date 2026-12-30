package matcher

import (
	"testing"
	"time"

	flyql "github.com/iamtelescope/flyql/golang/v3"
)

// The operator == of Go panics for arrays and objects, and compares two times
// with their zones.
func TestCompareColumns(t *testing.T) {
	day := time.Date(2024, 1, 1, 10, 0, 0, 0, time.UTC)
	cases := []struct {
		name  string
		a, b  any
		equal bool
	}{
		{"equal arrays", []any{int64(1)}, []any{int64(1)}, true},
		{"arrays", []any{int64(1)}, []any{int64(2)}, false},
		{"equal objects", map[string]any{"k": "v"}, map[string]any{"k": "v"}, true},
		{"array and text", []any{"x"}, "x", false},
		{"times in two zones", day, day.In(time.FixedZone("x", 3600)), true},
		{"times", day, day.Add(time.Second), false},
	}
	schema := flyql.NewColumnSchema(map[string]*flyql.Column{
		"a": {Name: "a", MatchName: "a", Type: flyql.TypeDateTime},
		"b": {Name: "b", MatchName: "b", Type: flyql.TypeDateTime},
	})
	queries := map[string]bool{"a = b": true, "a in [b]": true, "a not in [b]": false}
	for _, tc := range cases {
		for query, want := range queries {
			t.Run(tc.name+" "+query, func(t *testing.T) {
				result, err := flyql.Parse(query)
				if err != nil {
					t.Fatal(err)
				}
				evaluator := NewEvaluator()
				evaluator.Columns = schema
				got, err := evaluator.Evaluate(result.Root, NewRecord(map[string]any{"a": tc.a, "b": tc.b}))
				if err != nil {
					t.Fatal(err)
				}
				if got != (want == tc.equal) {
					t.Errorf("got %v", got)
				}
			})
		}
	}
}
