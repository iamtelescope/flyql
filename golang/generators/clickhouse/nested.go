package clickhouse

import (
	"fmt"
	"strings"

	flyql "github.com/iamtelescope/flyql/golang/v2"
)

// Nested columns.
//
// A column with Children is a group: it has no SQL of its own, and each child
// is a full column (identifier, type, values, children of its own). A key is
// resolved against the tree segment by segment: `subject.kind` is the child
// `kind` of the column `subject`. The segments that remain after a leaf are a
// path inside that leaf, by the type of the leaf, as for a top-level column.
//
// The generator code works on a flat column map and reads the first key
// segment as the column name. Two functions adapt nested columns to it:
//
//   - expandColumns adds each nested column to the map under its dotted
//     path ("subject.kind").
//   - resolveNestedKey rewrites a key so that its first segment is the
//     dotted path of the leaf.
//
// A map with no nested column and a key on a flat column pass through
// unchanged.

// nestedPathSeparator joins the names of a nested column path into the key
// under which expandColumns registers the column.
const nestedPathSeparator = "."

// expandColumns returns a column map that also has each nested column under
// its dotted path. It returns the input map if no column has children. A key
// that is already in the map is kept: an explicit entry wins.
func expandColumns(columns map[string]*Column) map[string]*Column {
	nested := false
	for _, column := range columns {
		if column != nil && len(column.Children) > 0 {
			nested = true
			break
		}
	}
	if !nested {
		return columns
	}
	expanded := make(map[string]*Column, len(columns)*2)
	for name, column := range columns {
		expanded[name] = column
	}
	for name, column := range columns {
		if column != nil {
			addNestedColumns(expanded, columns, name, column)
		}
	}
	return expanded
}

func addNestedColumns(expanded, explicit map[string]*Column, path string, column *Column) {
	for _, child := range column.Children {
		if child == nil {
			continue
		}
		childPath := path + nestedPathSeparator + child.nestedName()
		if _, isExplicit := explicit[childPath]; !isExplicit {
			expanded[childPath] = child
		}
		addNestedColumns(expanded, explicit, childPath, child)
	}
}

// childNames lists the names of the children of a column, in definition
// order, for an error message.
func childNames(column *Column) string {
	names := make([]string, 0, len(column.Children))
	for _, child := range column.Children {
		if child != nil {
			names = append(names, child.nestedName())
		}
	}
	return strings.Join(names, ", ")
}

// errColumnHasChildren is the error for a key that stops at a column that
// has children.
func errColumnHasChildren(path string, column *Column) error {
	return fmt.Errorf("%s has columns of its own: %s", path, childNames(column))
}

// resolveNestedKey resolves a key against the column tree.
//
// If the first segment names a column with children, the function walks the
// children while the next segment names a child, and returns a copy of the
// expression whose key starts with the dotted path of the column that it
// reached. `columns` must come from expandColumns, so that the dotted path
// is in the map.
//
// It returns the expression unchanged if the first segment names a flat
// column or no column (the caller reports an unknown column).
func resolveNestedKey(expr *flyql.Expression, columns map[string]*Column) (*flyql.Expression, error) {
	segments := expr.Key.Segments
	if len(segments) == 0 {
		return expr, nil
	}
	column, ok := columns[segments[0]]
	if !ok || column == nil || len(column.Children) == 0 {
		return expr, nil
	}
	path := segments[0]
	consumed := 1
	for len(column.Children) > 0 {
		if consumed == len(segments) {
			return nil, errColumnHasChildren(path, column)
		}
		child := findChild(column, segments[consumed])
		if child == nil {
			return nil, fmt.Errorf("unknown column: %s", path+nestedPathSeparator+segments[consumed])
		}
		path += nestedPathSeparator + child.nestedName()
		column = child
		consumed++
	}

	resolved := *expr
	resolved.Key.Segments = append([]string{path}, segments[consumed:]...)
	if len(expr.Key.QuotedSegments) >= consumed {
		resolved.Key.QuotedSegments = append([]bool{false}, expr.Key.QuotedSegments[consumed:]...)
	}
	return &resolved, nil
}

func findChild(column *Column, name string) *Column {
	for _, child := range column.Children {
		if child != nil && child.nestedName() == name {
			return child
		}
	}
	return nil
}

// nestedName is the name of a column as a key segment. Column.Name is the
// escaped SQL identifier, which is different from the name of the definition
// for a name that needs backticks.
func (c *Column) nestedName() string {
	if c.keyName != "" {
		return c.keyName
	}
	return c.Name
}
