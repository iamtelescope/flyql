package clickhouse

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v2"
)

type nestedColumnsFile struct {
	Columns map[string]ColumnDef `json:"columns"`
}

type nestedTestCase struct {
	Name                  string `json:"name"`
	Input                 string `json:"input"`
	ExpectedResult        string `json:"expected_result"`
	ExpectedSQL           string `json:"expected_sql,omitempty"`
	ExpectedErrorContains string `json:"expected_error_contains,omitempty"`
}

type nestedTestFile struct {
	Tests []nestedTestCase `json:"tests"`
}

// loadNestedColumns returns the flat test columns plus the nested columns of
// nested_columns.json.
func loadNestedColumns(t *testing.T) map[string]*Column {
	t.Helper()
	columns := loadColumns(t)
	data, err := os.ReadFile(filepath.Join(getTestDataDir(), "nested_columns.json"))
	if err != nil {
		t.Fatalf("failed to read nested_columns.json: %v", err)
	}
	var file nestedColumnsFile
	if err := json.Unmarshal(data, &file); err != nil {
		t.Fatalf("failed to parse nested_columns.json: %v", err)
	}
	for name, def := range file.Columns {
		columns[name] = NewColumn(def)
	}
	return columns
}

func loadNestedTestFile(t *testing.T, filename string) nestedTestFile {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(getTestDataDir(), filename))
	if err != nil {
		t.Fatalf("failed to read %s: %v", filename, err)
	}
	var file nestedTestFile
	if err := json.Unmarshal(data, &file); err != nil {
		t.Fatalf("failed to parse %s: %v", filename, err)
	}
	if len(file.Tests) == 0 {
		t.Fatalf("%s has no tests", filename)
	}
	return file
}

func checkNestedResult(t *testing.T, tc nestedTestCase, sql string, err error) {
	t.Helper()
	if tc.ExpectedResult == "error" {
		if err == nil {
			t.Fatalf("expected an error, got SQL %q", sql)
		}
		if !strings.Contains(err.Error(), tc.ExpectedErrorContains) {
			t.Fatalf("error %q does not contain %q", err.Error(), tc.ExpectedErrorContains)
		}
		return
	}
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if sql != tc.ExpectedSQL {
		t.Fatalf("SQL mismatch:\ngot:  %q\nwant: %q", sql, tc.ExpectedSQL)
	}
}

func TestNestedWhere(t *testing.T) {
	columns := loadNestedColumns(t)
	for _, tc := range loadNestedTestFile(t, "nested.json").Tests {
		t.Run(tc.Name, func(t *testing.T) {
			result, err := flyql.Parse(tc.Input)
			if err != nil {
				t.Fatalf("parse error: %v", err)
			}
			sql, err := ToSQLWhere(result.Root, columns)
			checkNestedResult(t, tc, sql, err)
		})
	}
}

func TestNestedSelect(t *testing.T) {
	columns := loadNestedColumns(t)
	for _, tc := range loadNestedTestFile(t, "select_nested.json").Tests {
		t.Run(tc.Name, func(t *testing.T) {
			result, err := ToSQLSelect(tc.Input, columns)
			sql := ""
			if result != nil {
				sql = result.SQL
			}
			checkNestedResult(t, tc, sql, err)
		})
	}
}

// The generator must not change the column map of the caller.
func TestNestedDoesNotChangeTheColumnMap(t *testing.T) {
	columns := loadNestedColumns(t)
	before := len(columns)
	result, err := flyql.Parse("subject.kind = 'user' and subject.owner.id = 1")
	if err != nil {
		t.Fatalf("parse error: %v", err)
	}
	if _, err := ToSQLWhere(result.Root, columns); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if _, err := ToSQLSelect("subject.kind", columns); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(columns) != before {
		t.Fatalf("the column map has %d entries after the call, want %d", len(columns), before)
	}
	if _, ok := columns["subject.kind"]; ok {
		t.Fatalf("the generator added a dotted key to the column map of the caller")
	}
}

// A map with no nested column is used as it is: no copy for flat schemas.
func TestExpandColumnsKeepsAFlatMap(t *testing.T) {
	flat := loadColumns(t)
	expanded := expandColumns(flat)
	if len(expanded) != len(flat) {
		t.Fatalf("a flat map changed size: %d -> %d", len(flat), len(expanded))
	}
	flat["__probe__"] = nil
	if _, ok := expanded["__probe__"]; !ok {
		t.Fatalf("expandColumns copied a map that has no nested column")
	}
}

// An explicit dotted entry in the column map wins over a nested child with
// the same path.
func TestNestedExplicitDottedEntryWins(t *testing.T) {
	columns := loadNestedColumns(t)
	columns["resource.kind"] = NewColumn(ColumnDef{Name: "kind", Type: columns["message"].RawType(), RawIdentifier: "explicit.kind"})
	result, err := ToSQLSelect("resource.kind", columns)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.SQL != "explicit.kind" {
		t.Fatalf("got %q, want the explicit entry", result.SQL)
	}
	parsed, err := flyql.Parse("resource.kind = 'x'")
	if err != nil {
		t.Fatalf("parse error: %v", err)
	}
	sql, err := ToSQLWhere(parsed.Root, columns)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !strings.HasPrefix(sql, "explicit.kind ") {
		t.Fatalf("got %q, want the explicit entry", sql)
	}
}

// One expression can be generated through the public single-expression API.
func TestNestedSingleExpressionAPI(t *testing.T) {
	columns := loadNestedColumns(t)
	parsed, err := flyql.Parse("subject.owner.id = 7")
	if err != nil {
		t.Fatalf("parse error: %v", err)
	}
	want, err := ToSQLWhere(parsed.Root, columns)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	got, err := ExpressionToSQLWhere(parsed.Root.Left.Expression, columns)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
	if parsed.Root.Left.Expression.Key.Segments[0] != "subject" {
		t.Fatalf("the generator changed the key of the caller: %v", parsed.Root.Left.Expression.Key.Segments)
	}
}

// ToFlyQLSchema carries the children to the canonical schema, so that the
// validator sees a nested column with its type and values.
func TestNestedToFlyQLSchema(t *testing.T) {
	columns := loadNestedColumns(t)
	schema := ToFlyQLSchema([]*Column{columns["subject"], columns["resource"], columns["message"]})

	kind := schema.Resolve([]string{"subject", "kind"})
	if kind == nil {
		t.Fatalf("subject.kind is not in the schema")
	}
	if kind.Type != flyql.TypeString {
		t.Fatalf("subject.kind has type %q, want string", kind.Type)
	}
	if len(kind.Values) != 3 || kind.Values[0] != "user" {
		t.Fatalf("subject.kind has values %v", kind.Values)
	}
	if id := schema.Resolve([]string{"subject", "owner", "id"}); id == nil || id.Type != flyql.TypeInt {
		t.Fatalf("subject.owner.id is not an int column in the schema: %+v", id)
	}
	if !schema.Resolve([]string{"subject"}).IsNested() {
		t.Fatalf("subject is not a nested column in the schema")
	}
	if schema.Resolve([]string{"subject", "foo"}) != nil {
		t.Fatalf("subject.foo resolved to a column")
	}
	if schema.Resolve([]string{"message"}) == nil {
		t.Fatalf("the flat column message is not in the schema")
	}

	codes := func(query string) []string {
		parsed, err := flyql.Parse(query)
		if err != nil {
			t.Fatalf("parse error: %v", err)
		}
		var out []string
		for _, d := range flyql.Diagnose(parsed.Root, schema, nil) {
			out = append(out, d.Code)
		}
		return out
	}
	if got := codes("subject.kind = 'user'"); len(got) != 0 {
		t.Fatalf("subject.kind = 'user' has diagnostics %v", got)
	}
	if got := codes("subject.owner.id = 1"); len(got) != 0 {
		t.Fatalf("subject.owner.id = 1 has diagnostics %v", got)
	}
	if got := codes("subject.foo = 1"); len(got) != 1 || got[0] != flyql.CodeUnknownColumn {
		t.Fatalf("subject.foo = 1 has diagnostics %v, want one unknown_column", got)
	}
}

// A column built as a struct literal (not through NewColumn) can have children.
func TestNestedStructLiteralColumns(t *testing.T) {
	leaf := NewColumn(ColumnDef{Name: "kind", Type: loadColumns(t)["message"].RawType(), RawIdentifier: "t.kind"})
	columns := map[string]*Column{"subject": {Name: "subject", Children: []*Column{leaf}}}
	result, err := ToSQLSelect("subject.kind", columns)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.SQL != "t.kind" {
		t.Fatalf("got %q, want t.kind", result.SQL)
	}
}
