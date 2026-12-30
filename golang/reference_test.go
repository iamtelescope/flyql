package flyql_test

// Tests for the agent reference (reference.go).
//
// The same checks run in Python and JavaScript against the same files:
//
//	docs/public/llms-full.txt            the full text, written by
//	                                     reference/generate.py. Equality with
//	                                     it in all three languages proves
//	                                     that they return the same text.
//	tests-data/reference/examples.json   each example of the text
//	reference/limits.json                the size limits

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v3"
	"github.com/iamtelescope/flyql/golang/v3/columns"
	"github.com/iamtelescope/flyql/golang/v3/flyqltype"
	"github.com/iamtelescope/flyql/golang/v3/transformers"
)

func readRepoFile(t *testing.T, parts ...string) []byte {
	t.Helper()
	_, thisFile, _, _ := runtime.Caller(0)
	path := filepath.Join(append([]string{filepath.Dir(thisFile), ".."}, parts...)...)
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	return data
}

type referenceLimits struct {
	Total    int            `json:"total"`
	Sections map[string]int `json:"sections"`
}

func loadReferenceLimits(t *testing.T) referenceLimits {
	t.Helper()
	var limits referenceLimits
	if err := json.Unmarshal(readRepoFile(t, "reference", "limits.json"), &limits); err != nil {
		t.Fatalf("parse limits.json: %v", err)
	}
	return limits
}

func TestReferenceMatchesGeneratedFile(t *testing.T) {
	want := string(readRepoFile(t, "docs", "public", "llms-full.txt"))
	if got := flyql.Reference(); got != want {
		t.Errorf("Reference() differs from docs/public/llms-full.txt; run `make generate-reference`\n got %d bytes, want %d bytes", len(got), len(want))
	}
}

func TestReferenceSectionIDs(t *testing.T) {
	want := []string{"filter", "columns", "dates", "errors"}
	ids := flyql.ReferenceSectionIDs()
	if !reflect.DeepEqual(ids, want) {
		t.Fatalf("ReferenceSectionIDs() = %v, want %v", ids, want)
	}
	// The returned slice is a copy.
	ids[0] = "changed"
	if got := flyql.ReferenceSectionIDs()[0]; got != "filter" {
		t.Errorf("ReferenceSectionIDs() is not a copy: first id is now %q", got)
	}
}

func TestReferenceSections(t *testing.T) {
	full := flyql.Reference()
	header := strings.SplitN(full, "\n", 2)[0]
	if !strings.HasPrefix(header, "# FlyQL ") || !strings.HasSuffix(header, " reference") {
		t.Fatalf("unexpected header line %q", header)
	}
	limits := loadReferenceLimits(t)

	for _, id := range flyql.ReferenceSectionIDs() {
		t.Run(id, func(t *testing.T) {
			text, err := flyql.ReferenceSection(id)
			if err != nil {
				t.Fatalf("ReferenceSection(%q): %v", id, err)
			}
			parts := strings.SplitN(text, "\n\n", 3)
			if len(parts) != 3 {
				t.Fatalf("section %q: expected header, intro and body", id)
			}
			if parts[0] != header {
				t.Errorf("section %q: header is %q, want %q", id, parts[0], header)
			}
			if !strings.HasPrefix(parts[2], "## "+id+"\n") {
				t.Errorf("section %q: body does not start with its heading", id)
			}
			if !strings.Contains(full, parts[2]) {
				t.Errorf("section %q: body is not a part of the full text", id)
			}
			limit, ok := limits.Sections[id]
			if !ok {
				t.Fatalf("limits.json has no limit for section %q", id)
			}
			if len(text) > limit {
				t.Errorf("section %q is %d bytes, limit is %d", id, len(text), limit)
			}
		})
	}
}

func TestReferenceUnknownSection(t *testing.T) {
	text, err := flyql.ReferenceSection("nope")
	if err == nil || text != "" {
		t.Fatalf("ReferenceSection(\"nope\") = %q, %v; want an error", text, err)
	}
	if !strings.Contains(err.Error(), `unknown reference section "nope"`) {
		t.Errorf("unexpected error text: %v", err)
	}
}

func TestReferenceTotalSizeLimit(t *testing.T) {
	limits := loadReferenceLimits(t)
	if size := len(flyql.Reference()); size > limits.Total {
		t.Errorf("the reference is %d bytes, limit is %d", size, limits.Total)
	}
}

func TestReferenceExamples(t *testing.T) {
	var examples map[string]map[string][]string
	if err := json.Unmarshal(readRepoFile(t, "tests-data", "reference", "examples.json"), &examples); err != nil {
		t.Fatalf("parse examples.json: %v", err)
	}
	caps := columns.Capabilities{Transformers: true, Renderers: true}
	parsers := map[string]func(string) error{
		"filter": func(text string) error {
			_, err := flyql.Parse(text)
			return err
		},
		"columns": func(text string) error {
			_, err := columns.Parse(text, caps)
			return err
		},
	}

	for group, parse := range parsers {
		if len(examples[group]["valid"]) == 0 || len(examples[group]["invalid"]) == 0 {
			t.Fatalf("examples.json: group %q has no examples", group)
		}
		for _, text := range examples[group]["valid"] {
			if err := parse(text); err != nil {
				t.Errorf("%s example must parse: %q: %v", group, text, err)
			}
		}
		for _, text := range examples[group]["invalid"] {
			if err := parse(text); err == nil {
				t.Errorf("%s mistake must fail: %q", group, text)
			}
		}
	}
}

type firstTransformer struct{}

func (firstTransformer) Name() string               { return "first" }
func (firstTransformer) Description() string        { return "Return the first item." }
func (firstTransformer) InputType() flyqltype.Type  { return flyqltype.Array }
func (firstTransformer) OutputType() flyqltype.Type { return flyqltype.String }
func (firstTransformer) ArgSchema() []transformers.ArgSpec {
	return []transformers.ArgSpec{{Type: flyqltype.Int, Required: false}}
}
func (firstTransformer) SQL(_, columnRef string, _ []any) string { return columnRef }
func (firstTransformer) Apply(value any, _ []any) any            { return value }

func TestReferenceHostRegistry(t *testing.T) {
	registry := transformers.NewRegistry()
	if err := registry.Register(firstTransformer{}); err != nil {
		t.Fatalf("register: %v", err)
	}
	opts := flyql.ReferenceOptions{TransformerRegistry: registry}
	line := "- `first(int?)`: array -> string. Return the first item."

	section, err := flyql.ReferenceSection("columns", opts)
	if err != nil {
		t.Fatalf("ReferenceSection: %v", err)
	}
	for name, text := range map[string]string{"Reference": flyql.Reference(opts), "ReferenceSection": section} {
		if !strings.Contains(text, line) {
			t.Errorf("%s with a host registry does not list the host transformer", name)
		}
		if strings.Contains(text, "- `upper`") {
			t.Errorf("%s with a host registry lists a transformer that the host did not register", name)
		}
	}
	if !strings.Contains(flyql.Reference(), "- `upper`") {
		t.Error("Reference() without options does not list the built-in transformers")
	}
	if strings.Contains(flyql.Reference(), "`first") {
		t.Error("Reference() without options lists a transformer that is not built in")
	}

	dates, _ := flyql.ReferenceSection("dates")
	datesWithRegistry, _ := flyql.ReferenceSection("dates", opts)
	if dates != datesWithRegistry {
		t.Error("the registry changed a section that has no transformer")
	}
}

func mustReferenceSection(t *testing.T, id string, opts flyql.ReferenceOptions) string {
	t.Helper()
	text, err := flyql.ReferenceSection(id, opts)
	if err != nil {
		t.Fatalf("ReferenceSection(%q): %v", id, err)
	}
	return text
}

func TestReferenceExamplesFollowHostRegistry(t *testing.T) {
	registry := transformers.NewRegistry()
	if err := registry.Register(firstTransformer{}); err != nil {
		t.Fatalf("register: %v", err)
	}
	opts := flyql.ReferenceOptions{TransformerRegistry: registry}

	filterText := mustReferenceSection(t, "filter", opts)
	if strings.Contains(filterText, "message|lower") {
		t.Error("the filter section has an example with a transformer that the registry does not have")
	}
	if !strings.Contains(filterText, "level = 'error' and status >= 500") {
		t.Error("the filter section lost an example that has no transformer")
	}

	columnsText := mustReferenceSection(t, "columns", opts)
	for _, absent := range []string{"|upper", "|lower", "|len", "|split", "count(*)"} {
		if strings.Contains(columnsText, absent) {
			t.Errorf("the columns section has %q, which needs a transformer that the registry does not have", absent)
		}
	}
	for _, present := range []string{"message msg          =>  message as msg", "The output type of a step"} {
		if !strings.Contains(columnsText, present) {
			t.Errorf("the columns section lost %q", present)
		}
	}

	fullText := flyql.Reference(opts)
	if strings.Contains(fullText, "\n\n\n") {
		t.Error("the text has two empty lines together")
	}
	if strings.Contains(fullText, "@@") {
		t.Error("the text has a template token")
	}

	// A registry that has the transformers of an example keeps the example.
	if err := registry.Register(transformers.DefaultRegistry().Get("upper")); err != nil {
		t.Fatalf("register: %v", err)
	}
	columnsText = mustReferenceSection(t, "columns", opts)
	if !strings.Contains(columnsText, "message|upper as msg") {
		t.Error("the columns section lost the example of a transformer that the registry has")
	}
	if strings.Contains(columnsText, "message|lower|len as size") {
		t.Error("the columns section has an example with a transformer that the registry does not have")
	}
}

func TestReferenceColumnsRegistry(t *testing.T) {
	upper := transformers.DefaultRegistry().Get("upper")
	small := transformers.NewRegistry()
	large := transformers.NewRegistry()
	for _, err := range []error{small.Register(upper), large.Register(upper), large.Register(firstTransformer{})} {
		if err != nil {
			t.Fatalf("register: %v", err)
		}
	}

	first := "- `first(int?)`: array -> string. Return the first item."
	opts := flyql.ReferenceOptions{TransformerRegistry: small, ColumnsTransformerRegistry: large}
	text := mustReferenceSection(t, "columns", opts)
	if !strings.Contains(text, first+" Not valid in a filter.\n") {
		t.Error("a transformer that is only in the columns registry has no mark")
	}
	if strings.Contains(text, "Not valid in a columns expression.") {
		t.Error("the text has a mark that it must not have")
	}
	for _, line := range strings.Split(text, "\n") {
		if strings.HasPrefix(line, "- `upper`") && strings.Contains(line, "Not valid") {
			t.Error("a transformer that is in the two registries has a mark")
		}
	}
	if !strings.Contains(text, "message|upper as msg") {
		t.Error("the columns section lost the example of a transformer that the columns registry has")
	}
	if !strings.Contains(flyql.Reference(opts), first+" Not valid in a filter.\n") {
		t.Error("Reference does not use the columns registry")
	}

	reversed := flyql.ReferenceOptions{TransformerRegistry: large, ColumnsTransformerRegistry: small}
	text = mustReferenceSection(t, "columns", reversed)
	if !strings.Contains(text, first+" Not valid in a columns expression.\n") {
		t.Error("a transformer that is only in the filter registry has no mark")
	}
	if strings.Contains(text, "Not valid in a filter.") {
		t.Error("the text has a mark that it must not have")
	}

	same := mustReferenceSection(t, "columns", flyql.ReferenceOptions{TransformerRegistry: small, ColumnsTransformerRegistry: small})
	if same != mustReferenceSection(t, "columns", flyql.ReferenceOptions{TransformerRegistry: small}) {
		t.Error("the same registry for the two contexts changed the text")
	}
	if strings.Contains(same, "Not valid") {
		t.Error("the same registry for the two contexts gave a mark")
	}
}
