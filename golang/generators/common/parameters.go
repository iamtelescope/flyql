package common

import (
	"fmt"

	flyql "github.com/iamtelescope/flyql/golang/v3"
)

// RefuseUnboundArguments returns an error if an argument of a transformer is
// a parameter without a value.
func RefuseUnboundArguments(transformers []flyql.Transformer) error {
	for _, t := range transformers {
		for _, arg := range t.Arguments {
			if p, ok := arg.(*flyql.Parameter); ok {
				return fmt.Errorf("unbound parameter '$%s' in transformer argument — call BindParams() before generating SQL", p.Name)
			}
		}
	}
	return nil
}
