package e2e_test

import (
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/iamtelescope/flyql/golang/v3/matcher"
)

type rowsFile struct {
	Rows []map[string]any `json:"rows"`
}

func loadMatcherRows(t *testing.T) []map[string]any {
	t.Helper()
	data, err := os.ReadFile(testDataPath("rows.json"))
	if err != nil {
		t.Fatalf("read rows.json: %v", err)
	}
	var f rowsFile
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatalf("parse rows.json: %v", err)
	}
	return f.Rows
}

func shouldSkipForMatcher(flyql string) bool {
	// Skip tests that reference columns not present in matcher rows, and a small set of
	// query fragments whose normalized matcher expectations don't line up with the shared
	// e2e test cases (the Go matcher supports temporal functions; these rows just aren't
	// seeded for them).
	// "nullable_field not in": SQL NOT IN follows three-valued logic and
	// drops NULL rows; the schema-free matcher matches them. Documented in
	// docs syntax/lists (NOT IN and SQL NULL).
	for _, skip := range []string{"tags.", "metadata.", "meta_json.", "meta.'dc.region'", "meta.'0'", "meta.tags.", "json_meta", "hello*'", "'*@", "created_at<=", "created_ts", "ago(", "now()", "today()", "startOf(", "nullable_field not in"} {
		if strings.Contains(flyql, skip) {
			return true
		}
	}
	return false
}

func TestMatcherE2E(t *testing.T) {
	rows := loadMatcherRows(t)
	testCases := loadTestCases(t)

	for _, tc := range testCases {
		tc := tc
		if shouldSkipForMatcher(tc.FlyQL) {
			continue
		}

		t.Run(tc.Name, func(t *testing.T) {
			r := testResult{
				Kind:        "where",
				Database:    "matcher",
				Name:        tc.Name,
				FlyQL:       tc.FlyQL,
				SQL:         "(in-memory)",
				ExpectedIDs: tc.ExpectedIDs,
			}

			parsed, err := parseCase(tc)
			if err != nil {
				r.Error = err.Error()
				addResult(r)
				t.Fatalf("parse error: %v", err)
			}

			var matchedIDs []int
			for _, row := range rows {
				matched, err := matcher.NewEvaluator().Evaluate(parsed.Root, matcher.NewRecord(row))
				if err != nil {
					r.Error = err.Error()
					addResult(r)
					t.Fatalf("matcher error: %v", err)
				}
				if matched {
					// JSON unmarshals numbers as float64
					if id, ok := row["id"].(float64); ok {
						matchedIDs = append(matchedIDs, int(id))
					}
				}
			}

			r.ReturnedIDs = matchedIDs
			r.Passed = idsMatch(tc.ExpectedIDs, matchedIDs)
			addResult(r)

			if !r.Passed {
				t.Errorf("expected %v, got %v", tc.ExpectedIDs, matchedIDs)
			}
		})
	}
}
