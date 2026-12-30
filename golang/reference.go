package flyql

import (
	"fmt"
	"sort"
	"strings"

	"github.com/iamtelescope/flyql/golang/v3/transformers"
)

// ReferenceOptions changes the text that Reference and ReferenceSection
// return.
type ReferenceOptions struct {
	// TransformerRegistry, if not nil, is the registry whose transformers the
	// text lists in place of the built-in transformers.
	//
	// The examples follow the registry: the text has no example that uses a
	// transformer that the registry does not have.
	TransformerRegistry *transformers.TransformerRegistry
	// ColumnsTransformerRegistry, if not nil, is the registry of the
	// transformers that a columns expression accepts, for a host that has
	// one set of transformers for filters and a different set for columns.
	// TransformerRegistry is then the registry for filters. The list has the
	// transformers of the two registries, and a transformer that is in only
	// one of them has a mark: "Not valid in a filter." or "Not valid in a
	// columns expression.".
	ColumnsTransformerRegistry *transformers.TransformerRegistry
}

const (
	referenceNotInFilter  = "Not valid in a filter."
	referenceNotInColumns = "Not valid in a columns expression."
	// referenceColumnsSection is the id of the section whose examples are
	// columns expressions.
	referenceColumnsSection = "columns"
)

// ReferenceSectionIDs returns the ids that ReferenceSection accepts, in the
// order of the text.
func ReferenceSectionIDs() []string {
	return append([]string(nil), referenceSectionIDs...)
}

// Reference returns the full FlyQL reference for AI agents as Markdown text.
//
// The text is generated from reference/reference.md.tmpl at the repo root and
// is embedded in the package, so a host gets the reference of the FlyQL
// version that it links against. The text is the same in Go, Python and
// JavaScript.
func Reference(opts ...ReferenceOptions) string {
	filterRegistry, columnsRegistry := referenceRegistries(opts)
	parts := make([]string, 0, len(referenceSectionIDs)+1)
	parts = append(parts, referenceHeader)
	for _, id := range referenceSectionIDs {
		parts = append(parts, referenceSectionText(id, filterRegistry, columnsRegistry))
	}
	return strings.Join(parts, "\n\n") + "\n"
}

// ReferenceSection returns the header and one section of the reference. The
// id is one of ReferenceSectionIDs; an unknown id is an error.
func ReferenceSection(id string, opts ...ReferenceOptions) (string, error) {
	if _, ok := referenceSections[id]; !ok {
		return "", fmt.Errorf("unknown reference section %q (valid: %s)", id, strings.Join(referenceSectionIDs, ", "))
	}
	filterRegistry, columnsRegistry := referenceRegistries(opts)
	return referenceHeader + "\n\n" + referenceSectionText(id, filterRegistry, columnsRegistry) + "\n", nil
}

// referenceRegistries returns the registry for filters and the registry for
// columns expressions. They are the same registry unless the host gives a
// ColumnsTransformerRegistry.
func referenceRegistries(opts []ReferenceOptions) (*transformers.TransformerRegistry, *transformers.TransformerRegistry) {
	filterRegistry := transformers.DefaultRegistry()
	if len(opts) > 0 && opts[0].TransformerRegistry != nil {
		filterRegistry = opts[0].TransformerRegistry
	}
	columnsRegistry := filterRegistry
	if len(opts) > 0 && opts[0].ColumnsTransformerRegistry != nil {
		columnsRegistry = opts[0].ColumnsTransformerRegistry
	}
	return filterRegistry, columnsRegistry
}

func referenceSectionText(id string, filterRegistry, columnsRegistry *transformers.TransformerRegistry) string {
	registry := filterRegistry
	if id == referenceColumnsSection {
		registry = columnsRegistry
	}
	text := referenceDropLines(referenceSections[id], referenceConditionalLines[id], registry)
	if !strings.Contains(text, referenceTransformersToken) {
		return text
	}
	return strings.Replace(text, referenceTransformersToken, renderReferenceTransformers(filterRegistry, columnsRegistry), 1)
}

// referenceDropLines removes each line that needs a transformer that the
// registry does not have. It also removes the empty line that would then
// follow a different empty line or be at the end of the text.
func referenceDropLines(text string, conditional map[string][]string, registry *transformers.TransformerRegistry) string {
	if len(conditional) == 0 {
		return text
	}
	lines := strings.Split(text, "\n")
	kept := make([]string, 0, len(lines))
	for _, line := range lines {
		missing := false
		for _, name := range conditional[line] {
			if registry.Get(name) == nil {
				missing = true
				break
			}
		}
		if missing {
			continue
		}
		if line == "" && len(kept) > 0 && kept[len(kept)-1] == "" {
			continue
		}
		kept = append(kept, line)
	}
	for len(kept) > 0 && kept[len(kept)-1] == "" {
		kept = kept[:len(kept)-1]
	}
	return strings.Join(kept, "\n")
}

func renderReferenceTransformers(filterRegistry, columnsRegistry *transformers.TransformerRegistry) string {
	names := columnsRegistry.Names()
	if columnsRegistry != filterRegistry {
		for _, name := range filterRegistry.Names() {
			if columnsRegistry.Get(name) == nil {
				names = append(names, name)
			}
		}
	}
	sort.Strings(names)
	lines := make([]string, 0, len(names))
	for _, name := range names {
		t := columnsRegistry.Get(name)
		mark := ""
		if t == nil {
			t = filterRegistry.Get(name)
			mark = referenceNotInColumns
		} else if filterRegistry.Get(name) == nil {
			mark = referenceNotInFilter
		}
		if t == nil {
			continue
		}
		args := make([]string, 0, len(t.ArgSchema()))
		for _, spec := range t.ArgSchema() {
			arg := string(spec.Type)
			if !spec.Required {
				arg += "?"
			}
			args = append(args, arg)
		}
		signature := name
		if len(args) > 0 {
			signature = name + "(" + strings.Join(args, ", ") + ")"
		}
		line := fmt.Sprintf("- `%s`: %s -> %s.", signature, t.InputType(), t.OutputType())
		if description := t.Description(); description != "" {
			line += " " + description
		}
		if mark != "" {
			line += " " + mark
		}
		lines = append(lines, line)
	}
	return strings.Join(lines, "\n")
}
