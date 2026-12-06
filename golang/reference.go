package flyql

import (
	"fmt"
	"sort"
	"strings"

	"github.com/iamtelescope/flyql/golang/v2/transformers"
)

// ReferenceOptions changes the text that Reference and ReferenceSection
// return.
type ReferenceOptions struct {
	// TransformerRegistry, if not nil, is the registry whose transformers the
	// text lists in place of the built-in transformers.
	TransformerRegistry *transformers.TransformerRegistry
}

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
	registry := referenceRegistry(opts)
	parts := make([]string, 0, len(referenceSectionIDs)+1)
	parts = append(parts, referenceHeader)
	for _, id := range referenceSectionIDs {
		parts = append(parts, referenceSectionText(id, registry))
	}
	return strings.Join(parts, "\n\n") + "\n"
}

// ReferenceSection returns the header and one section of the reference. The
// id is one of ReferenceSectionIDs; an unknown id is an error.
func ReferenceSection(id string, opts ...ReferenceOptions) (string, error) {
	if _, ok := referenceSections[id]; !ok {
		return "", fmt.Errorf("unknown reference section %q (valid: %s)", id, strings.Join(referenceSectionIDs, ", "))
	}
	return referenceHeader + "\n\n" + referenceSectionText(id, referenceRegistry(opts)) + "\n", nil
}

func referenceRegistry(opts []ReferenceOptions) *transformers.TransformerRegistry {
	if len(opts) > 0 && opts[0].TransformerRegistry != nil {
		return opts[0].TransformerRegistry
	}
	return transformers.DefaultRegistry()
}

func referenceSectionText(id string, registry *transformers.TransformerRegistry) string {
	text := referenceSections[id]
	if !strings.Contains(text, referenceTransformersToken) {
		return text
	}
	return strings.Replace(text, referenceTransformersToken, renderReferenceTransformers(registry), 1)
}

func renderReferenceTransformers(registry *transformers.TransformerRegistry) string {
	names := registry.Names()
	sort.Strings(names)
	lines := make([]string, 0, len(names))
	for _, name := range names {
		t := registry.Get(name)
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
		lines = append(lines, line)
	}
	return strings.Join(lines, "\n")
}
