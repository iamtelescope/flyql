package postgresql

import (
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v2"
)

// The generator must reject a Duration with a value or a unit outside the
// limits. The text parser does not make such a value. This is a guard for a
// host that builds or changes the AST in code.
func TestMutatedDurationIsRejected(t *testing.T) {
	cols := loadColumns(t)

	mutations := map[string]flyql.Duration{
		"value_above_limit":       {Value: 1000000000, Unit: "s"},
		"value_below_limit":       {Value: -1000000000, Unit: "s"},
		"value_overflows_in_week": {Value: 2635249153387078803, Unit: "w"},
		"unit_sql_text":           {Value: 1, Unit: "SECOND) OR TRUE --"},
		"unit_unknown":            {Value: 1, Unit: "y"},
		"unit_empty":              {Value: 1, Unit: ""},
	}

	for name, duration := range mutations {
		t.Run(name, func(t *testing.T) {
			res, err := flyql.Parse("created_at > ago(1h)")
			if err != nil {
				t.Fatalf("parse failed: %v", err)
			}
			// The query is valid before the mutation.
			if _, err := ToSQLWhere(res.Root, cols); err != nil {
				t.Fatalf("generation failed before the mutation: %v", err)
			}

			expr := findLeafExpression(res.Root)
			if expr == nil {
				t.Fatal("no leaf expression")
			}
			fc, ok := expr.Value.(*flyql.FunctionCall)
			if !ok {
				t.Fatalf("expected *flyql.FunctionCall, got %T", expr.Value)
			}
			fc.DurationArgs[0] = duration

			sql, err := ToSQLWhere(res.Root, cols)
			if err == nil {
				t.Fatalf("expected an error, got SQL: %s", sql)
			}
			if !strings.Contains(err.Error(), "invalid duration") {
				t.Fatalf("expected a duration error, got: %v", err)
			}
		})
	}
}

// A duration is at most 999,999,999 seconds, also in total for one ago()
// call. A longer one is outside the date range of a database. See the
// security audit recheck of 2026-12-07 (F10).
func TestDurationAboveTheSecondsLimitIsRejected(t *testing.T) {
	cols := loadColumns(t)

	cases := map[string][]flyql.Duration{
		"max_weeks":                  {{Value: 999999999, Unit: "w"}},
		"max_days":                   {{Value: 999999999, Unit: "d"}},
		"max_hours":                  {{Value: 999999999, Unit: "h"}},
		"weeks_above_limit":          {{Value: 1654, Unit: "w"}},
		"negative_weeks_above_limit": {{Value: -1654, Unit: "w"}},
		"total_above_limit":          {{Value: 1653, Unit: "w"}, {Value: 4, Unit: "d"}},
		"total_above_limit_of_many": {
			{Value: 999999999, Unit: "s"}, {Value: 999999999, Unit: "s"}, {Value: 999999999, Unit: "s"},
		},
	}

	for name, durations := range cases {
		t.Run(name, func(t *testing.T) {
			res, err := flyql.Parse("created_at > ago(1h)")
			if err != nil {
				t.Fatalf("parse failed: %v", err)
			}
			expr := findLeafExpression(res.Root)
			if expr == nil {
				t.Fatal("no leaf expression")
			}
			fc, ok := expr.Value.(*flyql.FunctionCall)
			if !ok {
				t.Fatalf("expected *flyql.FunctionCall, got %T", expr.Value)
			}
			fc.DurationArgs = durations

			sql, err := ToSQLWhere(res.Root, cols)
			if err == nil {
				t.Fatalf("expected an error, got SQL: %s", sql)
			}
			if !strings.Contains(err.Error(), "too large") {
				t.Fatalf("expected a duration error, got: %v", err)
			}
		})
	}
}

func TestDurationAtTheSecondsLimitIsAccepted(t *testing.T) {
	cols := loadColumns(t)
	res, err := flyql.Parse("created_at > ago(1653w3d1h46m39s)")
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if _, err := ToSQLWhere(res.Root, cols); err != nil {
		t.Fatalf("generation failed: %v", err)
	}
}
