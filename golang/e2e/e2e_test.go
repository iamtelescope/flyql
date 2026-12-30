package e2e_test

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"sync"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v3"
	clickhousegen "github.com/iamtelescope/flyql/golang/v3/generators/clickhouse"
	postgresqlgen "github.com/iamtelescope/flyql/golang/v3/generators/postgresql"
	starrocksgen "github.com/iamtelescope/flyql/golang/v3/generators/starrocks"
)

// ---------- shared test data types ----------

type testCase struct {
	Name        string   `json:"name"`
	FlyQL       string   `json:"flyql"`
	ExpectedIDs []int    `json:"expected_ids"`
	Databases   []string `json:"databases"`
	// Params are the values for flyql.BindParamsWithOptions. The text
	// "__flyql_unset__" is flyql.Unset, and {"$columnref": name} is a
	// flyql.ColumnRef.
	Params map[string]any `json:"params"`
}

// parseCase parses the query of the case and binds its parameters.
func parseCase(tc testCase) (*flyql.ParseResult, error) {
	parsed, err := flyql.Parse(tc.FlyQL)
	if err != nil || tc.Params == nil {
		return parsed, err
	}
	values := make(map[string]any, len(tc.Params))
	for name, value := range tc.Params {
		if value == "__flyql_unset__" {
			value = flyql.Unset
		} else if ref, ok := value.(map[string]any); ok {
			value = flyql.ColumnRef{Name: ref["$columnref"].(string)}
		}
		values[name] = value
	}
	return parsed, flyql.BindParamsWithOptions(parsed.Root, values, flyql.BindOptions{Interpolate: true})
}

type testCasesFile struct {
	Tests []testCase `json:"tests"`
}

type chColumnDef struct {
	Name        string   `json:"name"`
	Type        string   `json:"type"`
	Values      []string `json:"values"`
	DisplayName string   `json:"display_name"`
}

type pgColumnDef struct {
	Name        string   `json:"name"`
	Type        string   `json:"type"`
	Values      []string `json:"values"`
	DisplayName string   `json:"display_name"`
}

type chColumnsFile struct {
	Columns map[string]chColumnDef `json:"columns"`
}

type pgColumnsFile struct {
	Columns map[string]pgColumnDef `json:"columns"`
}

// ---------- report result ----------

type testResult struct {
	Kind         string     `json:"kind"` // "where" or "select"
	Database     string     `json:"database"`
	Name         string     `json:"name"`
	FlyQL        string     `json:"flyql"`
	SQL          string     `json:"sql"`
	ExpectedIDs  []int      `json:"expected_ids,omitempty"`
	ReturnedIDs  []int      `json:"returned_ids,omitempty"`
	ExpectedRows [][]string `json:"expected_rows,omitempty"`
	ReturnedRows [][]string `json:"returned_rows,omitempty"`
	// ExpectedError and DatabaseError are set for kind "where_error": the
	// database must reject the generated SQL with an error that contains
	// ExpectedError.
	ExpectedError string `json:"expected_error,omitempty"`
	DatabaseError string `json:"database_error,omitempty"`
	Passed        bool   `json:"passed"`
	Error         string `json:"error"`
}

// errorTestCase is a case where the database must reject the generated SQL.
type errorTestCase struct {
	Name                  string   `json:"name"`
	FlyQL                 string   `json:"flyql"`
	Databases             []string `json:"databases"`
	ExpectedErrorContains string   `json:"expected_error_contains"`
}

type errorTestCasesFile struct {
	Tests []errorTestCase `json:"tests"`
}

func loadErrorTestCases(t *testing.T) []errorTestCase {
	t.Helper()
	data, err := os.ReadFile(testDataPath("error_test_cases.json"))
	if err != nil {
		t.Fatalf("read error_test_cases.json: %v", err)
	}
	var f errorTestCasesFile
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatalf("parse error_test_cases.json: %v", err)
	}
	return f.Tests
}

type jsonReport struct {
	Language string       `json:"language"`
	Results  []testResult `json:"results"`
}

var (
	resultsMu sync.Mutex
	results   []testResult
)

func addResult(r testResult) {
	resultsMu.Lock()
	defer resultsMu.Unlock()
	results = append(results, r)
}

func idsMatch(expected, got []int) bool {
	if len(expected) != len(got) {
		return false
	}
	a := make([]int, len(expected))
	copy(a, expected)
	sort.Ints(a)
	b := make([]int, len(got))
	copy(b, got)
	sort.Ints(b)
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func formatIDs(ids []int) string {
	if len(ids) == 0 {
		return "[]"
	}
	s := "["
	for i, id := range ids {
		if i > 0 {
			s += ", "
		}
		s += fmt.Sprintf("%d", id)
	}
	return s + "]"
}

// ---------- TestMain: run tests then write report ----------

func TestMain(m *testing.M) {
	code := m.Run()
	writeJSONReport()
	os.Exit(code)
}

func writeJSONReport() {
	path := os.Getenv("E2E_REPORT_JSON")
	if path == "" {
		return
	}

	resultsMu.Lock()
	rs := make([]testResult, len(results))
	copy(rs, results)
	resultsMu.Unlock()

	report := jsonReport{
		Language: "go",
		Results:  rs,
	}

	data, err := json.MarshalIndent(report, "", "  ")
	if err != nil {
		fmt.Fprintf(os.Stderr, "warn: could not marshal JSON report: %v\n", err)
		return
	}

	if err := os.WriteFile(path, data, 0o644); err != nil {
		fmt.Fprintf(os.Stderr, "warn: could not write JSON report %s: %v\n", path, err)
		return
	}
	fmt.Printf("json report: %s\n", path)
}

// ---------- file loaders ----------

func repoRoot() string {
	_, file, _, _ := runtime.Caller(0)
	return filepath.Join(filepath.Dir(file), "..", "..")
}

func testDataPath(parts ...string) string {
	return filepath.Join(append([]string{repoRoot(), "tests-data", "e2e"}, parts...)...)
}

func loadTestCases(t *testing.T) []testCase {
	t.Helper()
	data, err := os.ReadFile(testDataPath("test_cases.json"))
	if err != nil {
		t.Fatalf("read test_cases.json: %v", err)
	}
	var f testCasesFile
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatalf("parse test_cases.json: %v", err)
	}
	return f.Tests
}

// loadNestedTestCases reads the WHERE cases for nested columns. They need
// the columns of nested_columns.json: see the add*NestedColumns functions.
func loadNestedTestCases(t *testing.T) []testCase {
	t.Helper()
	data, err := os.ReadFile(testDataPath("nested_test_cases.json"))
	if err != nil {
		t.Fatalf("read nested_test_cases.json: %v", err)
	}
	var f testCasesFile
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatalf("parse nested_test_cases.json: %v", err)
	}
	if len(f.Tests) == 0 {
		t.Fatalf("nested_test_cases.json has no tests")
	}
	return f.Tests
}

func readNestedColumns(t *testing.T, database string, into any) {
	t.Helper()
	data, err := os.ReadFile(testDataPath(database, "nested_columns.json"))
	if err != nil {
		t.Fatalf("read %s nested_columns.json: %v", database, err)
	}
	if err := json.Unmarshal(data, into); err != nil {
		t.Fatalf("parse %s nested_columns.json: %v", database, err)
	}
}

// addClickHouseNestedColumns adds the nested columns to a column map.
func addClickHouseNestedColumns(t *testing.T, cols map[string]*clickhousegen.Column) {
	t.Helper()
	var f struct {
		Columns map[string]clickhousegen.ColumnDef `json:"columns"`
	}
	readNestedColumns(t, "clickhouse", &f)
	for name, def := range f.Columns {
		cols[name] = clickhousegen.NewColumn(def)
	}
}

// addPostgreSQLNestedColumns adds the nested columns to a column map.
func addPostgreSQLNestedColumns(t *testing.T, cols map[string]*postgresqlgen.Column) {
	t.Helper()
	var f struct {
		Columns map[string]postgresqlgen.ColumnDef `json:"columns"`
	}
	readNestedColumns(t, "postgresql", &f)
	for name, def := range f.Columns {
		cols[name] = postgresqlgen.NewColumn(def)
	}
}

// addStarRocksNestedColumns adds the nested columns to a column map.
func addStarRocksNestedColumns(t *testing.T, cols map[string]*starrocksgen.Column) {
	t.Helper()
	var f struct {
		Columns map[string]starrocksgen.ColumnDef `json:"columns"`
	}
	readNestedColumns(t, "starrocks", &f)
	for name, def := range f.Columns {
		cols[name] = starrocksgen.NewColumn(def)
	}
}

func loadClickHouseColumns(t *testing.T) map[string]*clickhousegen.Column {
	t.Helper()
	data, err := os.ReadFile(testDataPath("clickhouse", "columns.json"))
	if err != nil {
		t.Fatalf("read clickhouse columns.json: %v", err)
	}
	var f chColumnsFile
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatalf("parse clickhouse columns.json: %v", err)
	}
	cols := make(map[string]*clickhousegen.Column, len(f.Columns))
	for name, def := range f.Columns {
		cols[name] = clickhousegen.NewColumn(clickhousegen.ColumnDef{
			Name:        def.Name,
			Type:        def.Type,
			Values:      def.Values,
			DisplayName: def.DisplayName,
		})
	}
	return cols
}

func loadPostgreSQLColumns(t *testing.T) map[string]*postgresqlgen.Column {
	t.Helper()
	data, err := os.ReadFile(testDataPath("postgresql", "columns.json"))
	if err != nil {
		t.Fatalf("read postgresql columns.json: %v", err)
	}
	var f pgColumnsFile
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatalf("parse postgresql columns.json: %v", err)
	}
	cols := make(map[string]*postgresqlgen.Column, len(f.Columns))
	for name, def := range f.Columns {
		cols[name] = postgresqlgen.NewColumn(postgresqlgen.ColumnDef{
			Name:        def.Name,
			Type:        def.Type,
			Values:      def.Values,
			DisplayName: def.DisplayName,
		})
	}
	return cols
}

type srColumnDef struct {
	Name        string   `json:"name"`
	Type        string   `json:"type"`
	Values      []string `json:"values"`
	DisplayName string   `json:"display_name"`
}

type srColumnsFile struct {
	Columns map[string]srColumnDef `json:"columns"`
}

func loadStarRocksColumns(t *testing.T) map[string]*starrocksgen.Column {
	t.Helper()
	data, err := os.ReadFile(testDataPath("starrocks", "columns.json"))
	if err != nil {
		t.Fatalf("read starrocks columns.json: %v", err)
	}
	var f srColumnsFile
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatalf("parse starrocks columns.json: %v", err)
	}
	cols := make(map[string]*starrocksgen.Column, len(f.Columns))
	for name, def := range f.Columns {
		cols[name] = starrocksgen.NewColumn(starrocksgen.ColumnDef{
			Name:        def.Name,
			Type:        def.Type,
			Values:      def.Values,
			DisplayName: def.DisplayName,
		})
	}
	return cols
}

type selectTestCase struct {
	Name                string     `json:"name"`
	SelectColumns       string     `json:"select_columns"`
	ExpectedColumnNames []string   `json:"expected_column_names,omitempty"`
	ExpectedRows        [][]string `json:"expected_rows"`
}

type selectTestCasesFile struct {
	Tests []selectTestCase `json:"tests"`
}

func loadSelectTestCases(t *testing.T, database string) []selectTestCase {
	t.Helper()
	data, err := os.ReadFile(testDataPath(database, "select_test_cases.json"))
	if err != nil {
		t.Fatalf("read %s/select_test_cases.json: %v", database, err)
	}
	var f selectTestCasesFile
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatalf("parse %s/select_test_cases.json: %v", database, err)
	}
	return f.Tests
}

func loadJoinSelectTestCases(t *testing.T, database string) []selectTestCase {
	t.Helper()
	data, err := os.ReadFile(testDataPath(database, "join_select_test_cases.json"))
	if err != nil {
		t.Fatalf("read %s/join_select_test_cases.json: %v", database, err)
	}
	var f selectTestCasesFile
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatalf("parse %s/join_select_test_cases.json: %v", database, err)
	}
	return f.Tests
}

func containsDB(databases []string, db string) bool {
	for _, d := range databases {
		if d == db {
			return true
		}
	}
	return false
}

// ---------- JOIN test support ----------

type joinColumnDef struct {
	Name          string   `json:"name"`
	Type          string   `json:"type"`
	Values        []string `json:"values"`
	DisplayName   string   `json:"display_name"`
	RawIdentifier string   `json:"raw_identifier"`
}

func loadJoinTestCases(t *testing.T) []testCase {
	t.Helper()
	data, err := os.ReadFile(testDataPath("join_test_cases.json"))
	if err != nil {
		t.Fatalf("read join_test_cases.json: %v", err)
	}
	var f testCasesFile
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatalf("parse join_test_cases.json: %v", err)
	}
	return f.Tests
}

func loadPostgreSQLJoinColumns(t *testing.T) map[string]*postgresqlgen.Column {
	t.Helper()
	data, err := os.ReadFile(testDataPath("postgresql", "join_columns.json"))
	if err != nil {
		t.Fatalf("read postgresql join_columns.json: %v", err)
	}
	type joinColumnsFile struct {
		Columns map[string]joinColumnDef `json:"columns"`
	}
	var f joinColumnsFile
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatalf("parse postgresql join_columns.json: %v", err)
	}
	cols := make(map[string]*postgresqlgen.Column, len(f.Columns))
	for name, def := range f.Columns {
		cols[name] = postgresqlgen.NewColumn(postgresqlgen.ColumnDef{
			Name:          def.Name,
			Type:          def.Type,
			Values:        def.Values,
			DisplayName:   def.DisplayName,
			RawIdentifier: def.RawIdentifier,
		})
	}
	return cols
}

func loadClickHouseJoinColumns(t *testing.T) map[string]*clickhousegen.Column {
	t.Helper()
	data, err := os.ReadFile(testDataPath("clickhouse", "join_columns.json"))
	if err != nil {
		t.Fatalf("read clickhouse join_columns.json: %v", err)
	}
	type joinColumnsFile struct {
		Columns map[string]joinColumnDef `json:"columns"`
	}
	var f joinColumnsFile
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatalf("parse clickhouse join_columns.json: %v", err)
	}
	cols := make(map[string]*clickhousegen.Column, len(f.Columns))
	for name, def := range f.Columns {
		cols[name] = clickhousegen.NewColumn(clickhousegen.ColumnDef{
			Name:          def.Name,
			Type:          def.Type,
			Values:        def.Values,
			DisplayName:   def.DisplayName,
			RawIdentifier: def.RawIdentifier,
		})
	}
	return cols
}

func loadStarRocksJoinColumns(t *testing.T) map[string]*starrocksgen.Column {
	t.Helper()
	data, err := os.ReadFile(testDataPath("starrocks", "join_columns.json"))
	if err != nil {
		t.Fatalf("read starrocks join_columns.json: %v", err)
	}
	type joinColumnsFile struct {
		Columns map[string]joinColumnDef `json:"columns"`
	}
	var f joinColumnsFile
	if err := json.Unmarshal(data, &f); err != nil {
		t.Fatalf("parse starrocks join_columns.json: %v", err)
	}
	cols := make(map[string]*starrocksgen.Column, len(f.Columns))
	for name, def := range f.Columns {
		cols[name] = starrocksgen.NewColumn(starrocksgen.ColumnDef{
			Name:          def.Name,
			Type:          def.Type,
			Values:        def.Values,
			DisplayName:   def.DisplayName,
			RawIdentifier: def.RawIdentifier,
		})
	}
	return cols
}
