package transformers

import (
	"fmt"
	"sort"

	"github.com/iamtelescope/flyql/golang/v2/flyqltype"
)

// TransformerRegistry holds a collection of named transformers.
//
// NewRegistry returns an empty registry and DefaultRegistry returns one with
// the built-in transformers. The zero value is also an empty registry that
// is ready to use.
type TransformerRegistry struct {
	transformers map[string]Transformer
}

// NewRegistry returns an empty TransformerRegistry. Use it when the host
// has its own set of transformers and does not support the built-in ones:
// a validator or generator that gets this registry reports a built-in
// transformer such as upper as unknown, unless the host registers it.
func NewRegistry() *TransformerRegistry {
	return &TransformerRegistry{
		transformers: make(map[string]Transformer),
	}
}

// Get returns the transformer with the given name, or nil if not found.
func (r *TransformerRegistry) Get(name string) Transformer {
	if r == nil {
		return nil
	}
	return r.transformers[name]
}

// Register adds a transformer to the registry. Returns an error if a
// transformer with the same name is already registered, or if the
// transformer declares flyqltype.Any as its OutputType or on any
// ArgSpec.Type. Any is a transformer-input sentinel only.
func (r *TransformerRegistry) Register(t Transformer) error {
	if r.transformers == nil {
		r.transformers = make(map[string]Transformer)
	}
	if _, exists := r.transformers[t.Name()]; exists {
		return fmt.Errorf("transformer '%s' is already registered", t.Name())
	}
	if t.OutputType() == flyqltype.Any {
		return fmt.Errorf("transformer %q: OutputType cannot be flyqltype.Any", t.Name())
	}
	for _, spec := range t.ArgSchema() {
		if spec.Type == flyqltype.Any {
			return fmt.Errorf("transformer %q: ArgSpec.Type cannot be flyqltype.Any", t.Name())
		}
	}
	r.transformers[t.Name()] = t
	return nil
}

// Names returns a sorted list of all registered transformer names.
func (r *TransformerRegistry) Names() []string {
	if r == nil {
		return []string{}
	}
	names := make([]string, 0, len(r.transformers))
	for name := range r.transformers {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

// DefaultRegistry returns a new TransformerRegistry pre-loaded with the
// built-in transformers (upper, lower, len, split, int, float, and toint and
// tofloat, which are int and float with a second name).
func DefaultRegistry() *TransformerRegistry {
	r := NewRegistry()
	_ = r.Register(Upper{})
	_ = r.Register(Lower{})
	_ = r.Register(Len{})
	_ = r.Register(Split{})
	_ = r.Register(Int{})
	_ = r.Register(ToInt{})
	_ = r.Register(Float{})
	_ = r.Register(ToFloat{})
	return r
}
