// Package values has the reading of the value side of a condition that the
// generators and the matcher share.
package values

import (
	"fmt"

	flyql "github.com/iamtelescope/flyql/golang/v3"
	"github.com/iamtelescope/flyql/golang/v3/literal"
)

// EachColumn calls check with each column on the value side of a condition:
// the value, and the elements of a list. A text that is not the name of a
// column gives an error.
func EachColumn(expr *flyql.Expression, check func(flyql.Key) error) error {
	if expr.Operator == flyql.OpTruthy {
		return nil
	}
	visit := func(value any) error {
		name := fmt.Sprintf("%v", value)
		key, err := flyql.ParseKey(name, 0)
		if err != nil || len(key.Transformers) > 0 {
			return UnknownColumn(name)
		}
		return check(key)
	}
	if expr.ValueType == literal.Column {
		if err := visit(expr.Value); err != nil {
			return err
		}
	}
	for i, value := range expr.Values {
		if i < len(expr.ValuesTypes) && expr.ValuesTypes[i] == literal.Column {
			if err := visit(value); err != nil {
				return err
			}
		}
	}
	return nil
}

// UnknownColumn returns the error for a name that the schema does not have.
func UnknownColumn(name string) error {
	return fmt.Errorf("unknown column: %s", name)
}
