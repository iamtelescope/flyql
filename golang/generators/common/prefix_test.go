package common_test

import (
	"runtime"
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v3"
	"github.com/iamtelescope/flyql/golang/v3/flyqltype"
	"github.com/iamtelescope/flyql/golang/v3/generators/clickhouse"
	"github.com/iamtelescope/flyql/golang/v3/generators/postgresql"
	"github.com/iamtelescope/flyql/golang/v3/generators/starrocks"
	"github.com/iamtelescope/flyql/golang/v3/matcher"
)

// A check of each prefix of a path of 20000 segments allocates 400 MB.
func TestDeepPathAllocationIsLinear(t *testing.T) {
	path := "b" + strings.Repeat(".x", 20_000)
	ch := map[string]*clickhouse.Column{
		"a": clickhouse.NewColumn(clickhouse.ColumnDef{Name: "a", Type: "String"}),
		"b": clickhouse.NewColumn(clickhouse.ColumnDef{Name: "b", Type: "JSON"}),
	}
	pg := map[string]*postgresql.Column{
		"a": postgresql.NewColumn(postgresql.ColumnDef{Name: "a", Type: "text"}),
		"b": postgresql.NewColumn(postgresql.ColumnDef{Name: "b", Type: "jsonb"}),
	}
	sr := map[string]*starrocks.Column{
		"a": starrocks.NewColumn(starrocks.ColumnDef{Name: "a", Type: "STRING"}),
		"b": starrocks.NewColumn(starrocks.ColumnDef{Name: "b", Type: "JSON"}),
	}
	schema := flyql.NewColumnSchema(map[string]*flyql.Column{
		"a": {Name: "a", Type: flyqltype.String},
		"b": {Name: "b", Type: flyqltype.JSON},
	})
	record := matcher.NewRecord(map[string]any{"a": "h", "b": map[string]any{}})
	runs := map[string]func(*flyql.Node) error{
		"clickhouse": func(n *flyql.Node) error { _, err := clickhouse.ToSQLWhere(n, ch); return err },
		"postgresql": func(n *flyql.Node) error { _, err := postgresql.ToSQLWhere(n, pg); return err },
		"starrocks":  func(n *flyql.Node) error { _, err := starrocks.ToSQLWhere(n, sr); return err },
		"matcher": func(n *flyql.Node) error {
			_, err := matcher.NewEvaluatorWithSchema(nil, "UTC", schema).Evaluate(n, record)
			return err
		},
	}
	res, err := flyql.Parse("a = " + path)
	if err != nil {
		t.Fatal(err)
	}
	for name, run := range runs {
		var before, after runtime.MemStats
		runtime.GC()
		runtime.ReadMemStats(&before)
		if err := run(res.Root); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		runtime.ReadMemStats(&after)
		if got := after.TotalAlloc - before.TotalAlloc; got > 100<<20 {
			t.Errorf("%s: allocated %d bytes", name, got)
		}
	}
}

func TestDeepPathFindsTheLongestName(t *testing.T) {
	name := "b" + strings.Repeat(".x", 9)
	columns := map[string]*postgresql.Column{}
	for id, column := range map[string]string{"c0": "b", "c1": "b.x", "c2": name} {
		columns[column] = postgresql.NewColumn(postgresql.ColumnDef{Name: column, Type: "text", RawIdentifier: id})
	}
	res, err := flyql.Parse("b = " + name)
	if err != nil {
		t.Fatal(err)
	}
	if sql, err := postgresql.ToSQLWhere(res.Root, columns); err != nil || sql != "c0 = c2" {
		t.Errorf("sql = %s, error = %v", sql, err)
	}
}
