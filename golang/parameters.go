package flyql

import (
	"github.com/iamtelescope/flyql/golang/v3/internal/params"
	"github.com/iamtelescope/flyql/golang/v3/literal"
)

// ParameterRef is one use of a parameter in a query.
type ParameterRef struct {
	Name       string
	Positional bool
	// Location is "value", "list", "function", "transformer_argument",
	// "renderer_argument" or "template".
	Location string
	// Range is nil when the position is not known: for the argument of a
	// function, and for a template in a string that has escape sequences.
	Range *Range
}

// ParametersOptions changes the behaviour of ParametersWithOptions.
type ParametersOptions struct {
	// Interpolate adds the references in the quoted strings to the result. A
	// part of a string that is not a correct template is not in the result;
	// BindParamsWithOptions gives the error for it.
	Interpolate bool
}

// Parameters returns the parameters of a parsed query, from left to right.
//
// In one condition, the order is: the value, the elements of the list, the
// arguments of the function, the arguments of the transformers of the key. A
// name that the query uses two times is in the result two times.
func Parameters(node *Node) []ParameterRef {
	return ParametersWithOptions(node, ParametersOptions{})
}

// ParametersWithOptions is Parameters with options.
func ParametersWithOptions(node *Node, opts ParametersOptions) []ParameterRef {
	c := &parameterCollector{interpolate: opts.Interpolate, refs: []ParameterRef{}}
	c.addNode(node)
	return c.refs
}

type parameterCollector struct {
	interpolate bool
	refs        []ParameterRef
}

func (c *parameterCollector) add(value any, location string, r *Range) {
	if p, ok := value.(*Parameter); ok {
		c.refs = append(c.refs, ParameterRef{Name: p.Name, Positional: p.Positional, Location: location, Range: r})
	}
}

// addTemplate adds the references in a quoted string. r is the range of the
// string with its quotes.
func (c *parameterCollector) addTemplate(value any, r *Range) {
	text, ok := value.(string)
	if !ok || !c.interpolate {
		return
	}
	for _, found := range params.References(text) {
		ref := ParameterRef{Name: found.Name, Location: "template"}
		if r != nil && found.InSource(r.Start, r.End) {
			ref.Range = &Range{Start: r.Start + 1 + found.Start, End: r.Start + 1 + found.End}
		}
		c.refs = append(c.refs, ref)
	}
}

func (c *parameterCollector) addArguments(arguments []any, ranges []Range, quoted []bool, location string) {
	for i, argument := range arguments {
		r := rangeAt(ranges, i)
		c.add(argument, location, r)
		if params.IsQuoted(quoted, i) {
			c.addTemplate(argument, r)
		}
	}
}

func (c *parameterCollector) addNode(node *Node) {
	if node == nil {
		return
	}
	c.addNode(node.Left)
	if node.Expression != nil {
		c.addExpression(node.Expression)
	}
	c.addNode(node.Right)
}

func (c *parameterCollector) addExpression(expr *Expression) {
	c.add(expr.Value, "value", expr.ValueRange)
	if expr.ValueType == literal.String {
		c.addTemplate(expr.Value, expr.ValueRange)
	}
	for i, value := range expr.Values {
		r := rangeAt(expr.ValueRanges, i)
		c.add(value, "list", r)
		if i < len(expr.ValuesTypes) && expr.ValuesTypes[i] == literal.String {
			c.addTemplate(value, r)
		}
	}
	if fc, ok := expr.Value.(*FunctionCall); ok {
		for _, p := range fc.ParameterArgs {
			c.add(p, "function", nil)
		}
	}
	for _, t := range expr.Key.Transformers {
		c.addArguments(t.Arguments, t.ArgumentRanges, t.QuotedArguments, "transformer_argument")
	}
}

// rangeAt returns a copy of the range with the given index, or nil.
func rangeAt(ranges []Range, i int) *Range {
	if i >= len(ranges) {
		return nil
	}
	r := ranges[i]
	return &r
}
