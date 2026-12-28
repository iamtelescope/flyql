package common

import (
	"fmt"

	flyql "github.com/iamtelescope/flyql/golang/v2"
	"github.com/iamtelescope/flyql/golang/v2/flyqltype"
	"github.com/iamtelescope/flyql/golang/v2/transformers"
)

// TransformerOutputType returns the output type of the last transformer in
// the chain. It returns "" for an empty chain or an unknown transformer.
func TransformerOutputType(keyTransformers []flyql.Transformer, registry *transformers.TransformerRegistry) flyqltype.Type {
	if len(keyTransformers) == 0 {
		return ""
	}
	if registry == nil {
		registry = transformers.DefaultRegistry()
	}
	last := registry.Get(keyTransformers[len(keyTransformers)-1].Name)
	if last == nil {
		return ""
	}
	return last.OutputType()
}

// TransformerInputType returns the input type of the first transformer in
// the chain. It returns "" for an empty chain or an unknown transformer.
func TransformerInputType(keyTransformers []flyql.Transformer, registry *transformers.TransformerRegistry) flyqltype.Type {
	if len(keyTransformers) == 0 {
		return ""
	}
	if registry == nil {
		registry = transformers.DefaultRegistry()
	}
	first := registry.Get(keyTransformers[0].Name)
	if first == nil {
		return ""
	}
	return first.InputType()
}

func isScalarTruthyType(valueType flyqltype.Type) bool {
	switch valueType {
	case flyqltype.String, flyqltype.Int, flyqltype.Float, flyqltype.Bool:
		return true
	}
	return false
}

// TruthyValueSQL returns the value part of a truthy test for an expression of
// the given type. The caller tests the presence of the value. With no type,
// the expression is a string.
func TruthyValueSQL(expr string, valueType flyqltype.Type) string {
	switch valueType {
	case flyqltype.Int, flyqltype.Float:
		return fmt.Sprintf("%s != 0", expr)
	case flyqltype.Bool:
		return expr
	case "", flyqltype.String:
		return fmt.Sprintf("%s != ''", expr)
	}
	return fmt.Sprintf("%s IS NOT NULL", expr)
}

// FalsyValueSQL returns the negation of TruthyValueSQL.
func FalsyValueSQL(expr string, valueType flyqltype.Type) string {
	switch valueType {
	case flyqltype.Int, flyqltype.Float:
		return fmt.Sprintf("%s = 0", expr)
	case flyqltype.Bool:
		return fmt.Sprintf("NOT %s", expr)
	case "", flyqltype.String:
		return fmt.Sprintf("%s = ''", expr)
	}
	return fmt.Sprintf("%s IS NULL", expr)
}

// FalsyChainValueSQL returns the value part of a falsy test for the result of
// a transformer chain. A chain that starts with a transformer that accepts
// any input (a cast) can give null for a value that is present, and null is
// falsy, so the test also accepts null.
func FalsyChainValueSQL(expr string, keyTransformers []flyql.Transformer, registry *transformers.TransformerRegistry) string {
	outputType := TransformerOutputType(keyTransformers, registry)
	if TransformerInputType(keyTransformers, registry) == flyqltype.Any {
		return FalsySQL(expr, outputType)
	}
	return FalsyValueSQL(expr, outputType)
}

// TruthySQL returns the full truthy test for an expression of the given type.
// It is the same test as the test for a column of that type.
func TruthySQL(expr string, valueType flyqltype.Type) string {
	if valueType == flyqltype.Bool {
		return expr
	}
	if valueType != "" && !isScalarTruthyType(valueType) {
		return fmt.Sprintf("(%s IS NOT NULL)", expr)
	}
	return fmt.Sprintf("(%s IS NOT NULL AND %s)", expr, TruthyValueSQL(expr, valueType))
}

// FalsySQL returns the negation of TruthySQL.
func FalsySQL(expr string, valueType flyqltype.Type) string {
	if valueType == flyqltype.Bool {
		return fmt.Sprintf("NOT %s", expr)
	}
	if valueType != "" && !isScalarTruthyType(valueType) {
		return fmt.Sprintf("(%s IS NULL)", expr)
	}
	return fmt.Sprintf("(%s IS NULL OR %s)", expr, FalsyValueSQL(expr, valueType))
}
