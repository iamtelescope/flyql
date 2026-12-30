package flyql

import (
	"fmt"
	"strings"

	"github.com/iamtelescope/flyql/golang/v3/flyqltype"
)

// Column is the canonical, schema-aware column type used by the validator
// and other consumers that need to reason about column type information
// independently of any specific dialect. Dialect-specific generators have
// their own opaque Column structs (clickhouse.Column, postgresql.Column,
// starrocks.Column); use the dialect's ToFlyQLSchema helper to bridge
// from a dialect column slice to a flyql.ColumnSchema.
type Column struct {
	Name          string
	Type          Type
	Values        []string
	DisplayName   string
	RawIdentifier string
	MatchName     string             // raw unescaped name for validator lookups; defaults to Name
	Suggest       bool               // whether this column appears in suggestions; defaults to true
	Children      map[string]*Column // nested child columns; nil means flat (leaf) column
	TZ            string             // IANA timezone name used when coercing naive datetime strings on this column (Date/DateTime only); empty = inherit Evaluator default
	ValueType     Type               // type of the values of a Map column, set by the host (Map(String, String) gives String); empty = not known, no check
	Unit          string             // numeric-value unit for DateTime columns: "ms" (default), "s", or "ns"; ignored for non-numeric values
}

// IsNested returns true if this column has children.
func (c *Column) IsNested() bool {
	return c.Children != nil
}

// NewColumn creates a Column with sensible defaults. MatchName is set to
// name. Suggest defaults to true.
func NewColumn(name string, t Type) Column {
	return Column{
		Name:      name,
		Type:      t,
		MatchName: name,
		Suggest:   true,
	}
}

// NewNestedColumn creates a Column with children. Suggest defaults to true.
func NewNestedColumn(name string, t Type, children map[string]*Column) Column {
	return Column{
		Name:      name,
		Type:      t,
		MatchName: name,
		Suggest:   true,
		Children:  children,
	}
}

// ColumnSchema wraps a set of columns with lookup by name and by nested path.
// The names are case-sensitive, as in the SQL generators: `Name` and `name` are
// different columns.
type ColumnSchema struct {
	columns map[string]*Column
}

// NewColumnSchema builds a ColumnSchema from a map of columns.
func NewColumnSchema(columns map[string]*Column) *ColumnSchema {
	return &ColumnSchema{columns: columns}
}

// Columns returns the column map.
func (cs *ColumnSchema) Columns() map[string]*Column {
	return cs.columns
}

// Get returns a top-level column, or nil.
func (cs *ColumnSchema) Get(name string) *Column {
	return cs.columns[name]
}

// Resolve walks the nested column tree by segments.
// Returns nil if any segment is unresolvable. Does NOT filter by Suggest.
func (cs *ColumnSchema) Resolve(segments []string) *Column {
	if len(segments) == 0 {
		return nil
	}
	col := cs.Get(segments[0])
	for _, segment := range segments[1:] {
		if col == nil {
			return nil
		}
		col = col.Children[segment]
	}
	return col
}

// HasPath reports if a record of this schema can have the path. A column that
// has no list of its children accepts any path below it.
func (cs *ColumnSchema) HasPath(segments []string) bool {
	if len(segments) == 0 {
		return false
	}
	if cs.Get(strings.Join(segments, ".")) != nil {
		return true
	}
	col := cs.Get(segments[0])
	for _, segment := range segments[1:] {
		if col == nil {
			return false
		}
		child := col.Children[segment]
		if child == nil {
			return flyqltype.TypePermitsUnknownChildren(col.Type) ||
				(col.Type == TypeArray || col.Type == TypeStruct) && len(col.Children) == 0
		}
		col = child
	}
	return col != nil
}

// FromColumns builds a ColumnSchema from a flat Column slice, keyed by MatchName.
// On duplicate MatchNames, the first occurrence wins (matches prior validator behavior).
func FromColumns(columns []Column) *ColumnSchema {
	m := make(map[string]*Column, len(columns))
	for i := len(columns) - 1; i >= 0; i-- {
		m[columns[i].MatchName] = &columns[i]
	}
	return NewColumnSchema(m)
}

// validFlyQLTypes is the set of accepted lowercase tokens for ParseType.
// Keep in sync with flyqltype.Type.
// Note: flyqltype.Any is intentionally excluded — it is a transformer
// input_type sentinel, not a column type.
var validFlyQLTypes = map[string]Type{
	"string":     TypeString,
	"int":        TypeInt,
	"float":      TypeFloat,
	"bool":       TypeBool,
	"date":       TypeDate,
	"datetime":   TypeDateTime,
	"duration":   TypeDuration,
	"array":      TypeArray,
	"map":        TypeMap,
	"struct":     TypeStruct,
	"json":       TypeJSON,
	"jsonstring": TypeJSONString,
	"unknown":    TypeUnknown,
}

// ParseType strictly parses a string into a flyql.Type. It returns an
// error for any value that is not one of the 11 valid lowercase tokens.
// Strict-mode parsing is mandatory: a lenient fallback to TypeUnknown
// would silently corrupt downstream consumers (validator, generators).
// See the unify-column-type-system spec, Tech Decision #21.
func ParseType(s string) (Type, error) {
	if t, ok := validFlyQLTypes[s]; ok {
		return t, nil
	}
	return TypeUnknown, fmt.Errorf("unknown flyql type: %q", s)
}

// FromPlainObject recursively converts a map[string]interface{} (e.g.
// from JSON) into a ColumnSchema. Each value should be a map with
// optional keys: "type", "children", "suggest", "values", "jsonstring".
//
// Strict mode: an unknown value for "type" returns an error. The legacy
// key "normalized_type" is detected and returns a targeted migration
// error pointing at docs.flyql.dev/advanced/column-types.
func FromPlainObject(obj map[string]any) (*ColumnSchema, error) {
	m := make(map[string]*Column, len(obj))
	for name, raw := range obj {
		col, err := columnFromPlainObject(name, raw)
		if err != nil {
			return nil, err
		}
		if col != nil {
			m[name] = col
		}
	}
	return NewColumnSchema(m), nil
}

func columnFromPlainObject(name string, raw any) (*Column, error) {
	dict, ok := raw.(map[string]any)
	if !ok {
		return nil, nil
	}
	if _, hasLegacy := dict["normalized_type"]; hasLegacy {
		return nil, fmt.Errorf(
			"column %q: %q field has been renamed to %q in canonical column JSON; see migration guide at docs.flyql.dev/advanced/column-types",
			name, "normalized_type", "type",
		)
	}
	if _, hasJSONString := dict["jsonstring"]; hasJSONString {
		return nil, fmt.Errorf(
			"column %q: the 'jsonstring' boolean field has been removed; declare the column with \"type\": \"jsonstring\" instead; see migration guide at docs.flyql.dev/advanced/column-types",
			name,
		)
	}
	col := &Column{
		Name:      name,
		MatchName: name,
		Suggest:   true,
		Type:      TypeUnknown,
	}
	if t, ok := dict["type"].(string); ok {
		parsed, err := ParseType(t)
		if err != nil {
			return nil, fmt.Errorf("column %q: %w", name, err)
		}
		col.Type = parsed
	}
	if s, ok := dict["suggest"].(bool); ok {
		col.Suggest = s
	}
	if vals, ok := dict["values"].([]any); ok {
		for _, v := range vals {
			if s, ok := v.(string); ok {
				col.Values = append(col.Values, s)
			}
		}
	}
	if children, ok := dict["children"].(map[string]any); ok {
		col.Children = make(map[string]*Column, len(children))
		for childName, childRaw := range children {
			child, err := columnFromPlainObject(childName, childRaw)
			if err != nil {
				return nil, err
			}
			if child != nil {
				col.Children[childName] = child
			}
		}
	}
	if tz, ok := dict["tz"].(string); ok {
		col.TZ = tz
	}
	if unit, ok := dict["unit"].(string); ok {
		col.Unit = unit
	}
	if vt, ok := dict["value_type"].(string); ok && vt != "" {
		parsed, err := ParseType(vt)
		if err != nil {
			return nil, fmt.Errorf("column %q: value_type: %w", name, err)
		}
		col.ValueType = parsed
	}
	return col, nil
}

// AsPlainObject serializes a Column to a map shape that round-trips through
// columnFromPlainObject. Empty-valued optional fields (TZ, Unit, empty
// Values, nil Children, etc.) are omitted so the output stays minimal.
func (c *Column) AsPlainObject() map[string]any {
	result := map[string]any{"type": string(c.Type)}
	if len(c.Values) > 0 {
		vals := make([]any, len(c.Values))
		for i, v := range c.Values {
			vals[i] = v
		}
		result["values"] = vals
	}
	if c.DisplayName != "" {
		result["display_name"] = c.DisplayName
	}
	if c.RawIdentifier != "" {
		result["raw_identifier"] = c.RawIdentifier
	}
	if c.MatchName != "" && c.MatchName != c.Name {
		result["match_name"] = c.MatchName
	}
	if !c.Suggest {
		result["suggest"] = c.Suggest
	}
	if c.Children != nil {
		children := make(map[string]any, len(c.Children))
		for k, child := range c.Children {
			if child != nil {
				children[k] = child.AsPlainObject()
			}
		}
		result["children"] = children
	}
	if c.TZ != "" {
		result["tz"] = c.TZ
	}
	if c.Unit != "" {
		result["unit"] = c.Unit
	}
	if c.ValueType != "" {
		result["value_type"] = string(c.ValueType)
	}
	return result
}
