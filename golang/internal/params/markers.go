package params

import "fmt"

// UnsetType is the type of flyql.Unset.
type UnsetType struct{}

func (UnsetType) String() string { return "Unset" }

// ColumnRef is a value for BindParams: the name of a column, not a string.
type ColumnRef struct {
	Name string
}

// IsUnset reports if the value is flyql.Unset.
func IsUnset(value any) bool {
	_, ok := value.(UnsetType)
	return ok
}

// refuseMarker returns an error for a value that is correct only as the value
// of a condition.
func refuseMarker(value any, name string) error {
	switch value.(type) {
	case UnsetType:
		//lint:ignore ST1005 Unset is a name, and the text is the same in all languages
		return fmt.Errorf("Unset is not allowed here: $%s", name)
	case ColumnRef:
		return fmt.Errorf("ColumnRef is not allowed here: $%s", name)
	}
	return nil
}
