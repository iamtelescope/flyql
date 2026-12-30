package columns

import (
	"regexp"
	"strings"

	flyql "github.com/iamtelescope/flyql/golang/v3"
	"github.com/iamtelescope/flyql/golang/v3/internal/params"
)

var (
	parameterName  = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)
	parameterIndex = regexp.MustCompile(`^[0-9]+$`)
)

// parseParameter reads $name, ${name} or $1. When the text is not correct, it
// returns the message and the code of the error.
func parseParameter(text string) (param *flyql.Parameter, message string, errno int) {
	name := text[1:]
	if strings.HasPrefix(name, "{") {
		if !strings.Contains(name, "}") {
			return nil, "unclosed parameter brace", columnsErrUnclosedParameterBrace
		}
		if !strings.HasSuffix(name, "}") {
			return nil, "invalid parameter name", columnsErrInvalidParameterName
		}
		name = name[1 : len(name)-1]
	}
	message = "invalid parameter name"
	switch {
	case parameterName.MatchString(name):
		return &flyql.Parameter{Name: name}, "", 0
	case parameterIndex.MatchString(name):
		if strings.Trim(name, "0") != "" {
			return &flyql.Parameter{Name: name, Positional: true}, "", 0
		}
		message = "positional parameters are 1-indexed"
	case name == "":
		message = "empty parameter name"
	}
	return nil, message, columnsErrInvalidParameterName
}

// Parameters returns the parameters of a parsed column list, from left to
// right. The location is "transformer_argument" or "renderer_argument". With
// Interpolate, the result also has the references in the quoted strings, with
// the location "template".
func Parameters(cols []ParsedColumn, opts flyql.ParametersOptions) []flyql.ParameterRef {
	refs := []flyql.ParameterRef{}
	add := func(arguments []any, ranges []flyql.Range, quoted []bool, location string) {
		for i, argument := range arguments {
			var source *flyql.Range
			if i < len(ranges) {
				r := ranges[i]
				source = &r
			}
			switch v := argument.(type) {
			case *flyql.Parameter:
				refs = append(refs, flyql.ParameterRef{Name: v.Name, Positional: v.Positional, Location: location, Range: source})
			case string:
				if !opts.Interpolate || !params.IsQuoted(quoted, i) {
					continue
				}
				for _, found := range params.References(v) {
					ref := flyql.ParameterRef{Name: found.Name, Location: "template"}
					if source != nil && found.InSource(source.Start, source.End) {
						ref.Range = &flyql.Range{Start: source.Start + 1 + found.Start, End: source.Start + 1 + found.End}
					}
					refs = append(refs, ref)
				}
			}
		}
	}
	for _, col := range cols {
		for i, t := range col.Transformers {
			var ranges []flyql.Range
			if i < len(col.TransformerRanges) {
				ranges = col.TransformerRanges[i].ArgumentRanges
			}
			add(t.Arguments, ranges, t.QuotedArguments, "transformer_argument")
		}
		for i, r := range col.Renderers {
			var ranges []flyql.Range
			if i < len(col.RendererRanges) {
				ranges = col.RendererRanges[i].ArgumentRanges
			}
			add(r.Arguments, ranges, r.QuotedArguments, "renderer_argument")
		}
	}
	return refs
}

// BindParams puts values in the place of the parameters of a parsed column
// list. It changes the columns in place. A value must be a string or a
// number. The text of a template gets no escaping.
//
// It returns an error for the same causes as flyql.BindParamsWithOptions.
func BindParams(cols []ParsedColumn, values map[string]any, opts flyql.BindOptions) error {
	binder := params.NewBinder(values, opts.Interpolate, opts.Modifiers)
	bind := func(kind string, arguments []any, quoted []bool) error {
		for i, argument := range arguments {
			var err error
			switch v := argument.(type) {
			case *flyql.Parameter:
				arguments[i], err = binder.ResolveArgument(kind, v.Name, v.Positional)
			case string:
				if params.IsQuoted(quoted, i) {
					arguments[i], err = binder.Expand(v, params.EscapeNone)
				}
			}
			if err != nil {
				return err
			}
		}
		return nil
	}
	for _, col := range cols {
		for _, t := range col.Transformers {
			if err := bind("transformer", t.Arguments, t.QuotedArguments); err != nil {
				return err
			}
		}
		for _, r := range col.Renderers {
			if err := bind("renderer", r.Arguments, r.QuotedArguments); err != nil {
				return err
			}
		}
	}
	return binder.Finish(opts.AllowUnused)
}
