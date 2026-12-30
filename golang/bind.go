package flyql

import (
	"fmt"
	"math/big"
	"slices"
	"strconv"
	"strings"

	"github.com/iamtelescope/flyql/golang/v3/internal/params"
	"github.com/iamtelescope/flyql/golang/v3/literal"
)

var durationUnits = map[string]bool{
	"s": true,
	"m": true,
	"h": true,
	"d": true,
	"w": true,
}

// valueTypeFor maps a Go value to its FlyQL ValueType. Returns an error on
// unsupported types.
func valueTypeFor(value any) (literal.LiteralKind, error) {
	if value == nil {
		return literal.Null, nil
	}
	switch v := value.(type) {
	case bool:
		return literal.Boolean, nil
	case int:
		return literal.Integer, nil
	case int8, int16, int32, int64:
		return literal.Integer, nil
	case uint, uint8, uint16, uint32:
		return literal.Integer, nil
	case uint64:
		if v > uint64(^uint64(0)>>1) { // > math.MaxInt64
			return literal.BigInt, nil
		}
		return literal.Integer, nil
	case *big.Int:
		if v == nil {
			return literal.Null, nil
		}
		if v.IsInt64() {
			return literal.Integer, nil
		}
		return literal.BigInt, nil
	case float32, float64:
		return literal.Float, nil
	case string:
		return literal.String, nil
	}
	return "", fmt.Errorf("unsupported parameter value type: %T", value)
}

// typedValue returns a bound value and its kind, as the parser gives them.
func typedValue(value any) (any, literal.LiteralKind, error) {
	if ref, ok := value.(ColumnRef); ok {
		key, err := ParseKey(ref.Name, 0)
		if err != nil || len(key.Segments) == 0 || slices.Contains(key.Segments, "") || len(key.Transformers) > 0 {
			return nil, "", fmt.Errorf("invalid column reference: %s", ref.Name)
		}
		return ref.Name, literal.Column, nil
	}
	if number, ok := value.(*big.Int); ok {
		switch {
		case number == nil:
			// A JSON null in a list of *big.Int.
			return nil, literal.Null, nil
		case number.IsInt64():
			value = number.Int64()
		case number.IsUint64():
			value = number.Uint64()
		}
	}
	kind, err := valueTypeFor(value)
	return value, kind, err
}

// bindUnset marks the condition as "no filter". removeUnset removes it.
func bindUnset(expr *Expression) {
	expr.Value = true
	expr.ValueType = literal.Constant
	expr.Values = nil
	expr.ValuesTypes = nil
}

// withoutUnset returns the node without the conditions that are "no filter",
// or nil when nothing stays.
func withoutUnset(node *Node) *Node {
	if node == nil {
		return nil
	}
	if node.Expression != nil {
		if node.Expression.ValueType == literal.Constant {
			return nil
		}
		return node
	}
	left, right := withoutUnset(node.Left), withoutUnset(node.Right)
	if left != nil && right != nil {
		node.Left, node.Right = left, right
		return node
	}
	only := left
	if only == nil {
		only = right
	}
	if only != nil && node.Negated {
		only.Negated = !only.Negated
		// The caller can have a reference to this node: keep its meaning.
		node.Negated = false
	}
	return only
}

func firstLeafNode(node *Node) *Node {
	child := node.Left
	if child == nil {
		child = node.Right
	}
	if child == nil {
		return node
	}
	return firstLeafNode(child)
}

// removeUnset removes the conditions that are "no filter", as if the query did
// not have them. When nothing stays, the query is one constant that is true.
func removeUnset(root *Node) {
	if root.Expression != nil {
		if root.Expression.ValueType == literal.Constant {
			root.Negated = false
		}
		return
	}
	leaf := firstLeafNode(root)
	left, right := withoutUnset(root.Left), withoutUnset(root.Right)
	if left != nil && right != nil {
		root.Left, root.Right = left, right
		return
	}
	only := left
	if only == nil {
		only = right
	}
	if only == nil {
		leaf.Negated = false
		root.Negated = false
		only = leaf
	}
	// The same form as the parser gives for the query without the conditions.
	if only.Expression == nil && !only.Negated {
		root.Left, root.Right = only.Left, only.Right
		root.BoolOperator = only.BoolOperator
		root.BoolOperatorRange = only.BoolOperatorRange
		return
	}
	root.Left, root.Right = only, nil
	if only.Expression == nil {
		root.Left, root.Right = nil, only
	}
	root.BoolOperator = BoolOpAnd
	root.BoolOperatorRange = nil
}

func refuseUnsetElement(value any, name string) error {
	if params.IsUnset(value) {
		//lint:ignore ST1005 Unset is a name, and the text is the same in all languages
		return fmt.Errorf("Unset is allowed only as the whole value: $%s", name)
	}
	return nil
}

// parseDuration parses a string like "5m" or "1h" into a Duration.
func parseDuration(value string) (Duration, error) {
	if len(value) < 2 {
		return Duration{}, fmt.Errorf("invalid duration value: %q", value)
	}
	unit := value[len(value)-1:]
	if !durationUnits[unit] {
		return Duration{}, fmt.Errorf("invalid duration unit '%s' - expected one of s, m, h, d, w", unit)
	}
	// Only an optional minus sign and ASCII digits: ParseInt also accepts "+".
	digits := strings.TrimPrefix(value[:len(value)-1], "-")
	if digits == "" || strings.Trim(digits, "0123456789") != "" {
		return Duration{}, fmt.Errorf("invalid duration value: %q", value)
	}
	num, err := strconv.ParseInt(value[:len(value)-1], 10, 64)
	if err != nil {
		return Duration{}, fmt.Errorf("invalid duration value: %q", value)
	}
	d := Duration{Value: num, Unit: unit}
	if err := ValidateDuration(d); err != nil {
		return Duration{}, fmt.Errorf("invalid duration value: %q", value)
	}
	return d, nil
}

type bindState struct {
	*params.Binder
	unset []*Expression
}

func (s *bindState) resolveScalar(p *Parameter) (any, error) {
	return s.ResolveScalar(p.Name, p.Positional)
}

func (s *bindState) resolvePlain(p *Parameter) (any, error) {
	return s.ResolvePlain(p.Name, p.Positional)
}

// bindKey resolves the parameters in the transformer arguments of a key.
func (s *bindState) bindKey(key *Key) error {
	for _, t := range key.Transformers {
		for i, arg := range t.Arguments {
			var err error
			switch v := arg.(type) {
			case *Parameter:
				t.Arguments[i], err = s.ResolveArgument("transformer", v.Name, v.Positional)
			case string:
				if params.IsQuoted(t.QuotedArguments, i) {
					t.Arguments[i], err = s.Expand(v, params.EscapeNone)
				}
			}
			if err != nil {
				return err
			}
		}
	}
	return nil
}

// bindList resolves a parameter that is the whole list of `in` or `not in`.
// The result is the same as the expression of a literal list.
func (s *bindState) bindList(expr *Expression, p *Parameter) error {
	v, isList, err := s.ResolveList(p.Name, p.Positional)
	if err != nil {
		return err
	}
	if params.IsUnset(v) {
		s.unset = append(s.unset, expr)
		return nil
	}
	if !isList {
		return fmt.Errorf("list parameter expects an array: $%s", p.Name)
	}
	items, _ := params.ArrayItems(v)
	var values []any
	var types []literal.LiteralKind
	for _, item := range items {
		if err := refuseUnsetElement(item, p.Name); err != nil {
			return err
		}
		if err := s.ChargeText(item); err != nil {
			return err
		}
	}
	for _, item := range items {
		value, vt, err := typedValue(item)
		if err != nil {
			return err
		}
		values = append(values, value)
		types = append(types, vt)
	}
	expr.Values = values
	expr.ValuesTypes = types
	expr.Value = nil
	expr.ValueType = ""
	return nil
}

func (s *bindState) bindFunctionCall(fc *FunctionCall) error {
	if len(fc.ParameterArgs) == 0 {
		return nil
	}

	switch fc.Name {
	case "ago":
		for _, p := range fc.ParameterArgs {
			v, err := s.resolvePlain(p)
			if err != nil {
				return err
			}
			switch val := v.(type) {
			case string:
				d, err := parseDuration(val)
				if err != nil {
					return err
				}
				fc.DurationArgs = append(fc.DurationArgs, d)
			case Duration:
				if err := ValidateDuration(val); err != nil {
					return err
				}
				fc.DurationArgs = append(fc.DurationArgs, val)
			default:
				return fmt.Errorf("ago() parameter must be a duration string or Duration, got %T", v)
			}
		}
		// The limit also applies to the total of the durations.
		if err := ValidateDurations(fc.DurationArgs); err != nil {
			return err
		}
	case "today":
		if len(fc.ParameterArgs) > 1 {
			return fmt.Errorf("today() accepts at most one parameter (timezone)")
		}
		v, err := s.resolvePlain(fc.ParameterArgs[0])
		if err != nil {
			return err
		}
		tz, ok := v.(string)
		if !ok {
			return fmt.Errorf("today() timezone parameter must be a string, got %T", v)
		}
		fc.Timezone = tz
	case "startOf":
		idx := 0
		if fc.Unit == "" {
			v, err := s.resolvePlain(fc.ParameterArgs[idx])
			if err != nil {
				return err
			}
			unit, ok := v.(string)
			if !ok {
				return fmt.Errorf("startOf() unit parameter must be a string, got %T", v)
			}
			if unit != "day" && unit != "week" && unit != "month" {
				return fmt.Errorf("invalid unit '%s' - expected 'day', 'week', or 'month'", unit)
			}
			fc.Unit = unit
			idx++
		}
		if idx < len(fc.ParameterArgs) {
			v, err := s.resolvePlain(fc.ParameterArgs[idx])
			if err != nil {
				return err
			}
			tz, ok := v.(string)
			if !ok {
				return fmt.Errorf("startOf() timezone parameter must be a string, got %T", v)
			}
			fc.Timezone = tz
			idx++
		}
		if idx < len(fc.ParameterArgs) {
			return fmt.Errorf("startOf() accepts at most two parameters (unit, timezone)")
		}
	case "now":
		return fmt.Errorf("now() does not accept arguments")
	default:
		return fmt.Errorf("unknown function: %s", fc.Name)
	}

	fc.ParameterArgs = nil
	return nil
}

func (s *bindState) bindExpression(expr *Expression) error {
	if err := s.bindValue(expr); err != nil {
		return err
	}
	return s.bindKey(&expr.Key)
}

func (s *bindState) bindValue(expr *Expression) error {
	switch v := expr.Value.(type) {
	case *Parameter:
		if expr.Operator == OpIn || expr.Operator == OpNotIn {
			return s.bindList(expr, v)
		}
		val, err := s.resolveScalar(v)
		if err != nil {
			return err
		}
		if params.IsUnset(val) {
			s.unset = append(s.unset, expr)
			return nil
		}
		val, vt, err := typedValue(val)
		if err != nil {
			return err
		}
		expr.Value = val
		expr.ValueType = vt
		return nil
	case *FunctionCall:
		return s.bindFunctionCall(v)
	case string:
		if expr.ValueType == literal.String {
			text, err := s.Expand(v, escapeFor(expr.Operator))
			if err != nil {
				return err
			}
			expr.Value = text
			return nil
		}
	}

	if expr.Values != nil {
		newValues := make([]any, len(expr.Values))
		newTypes := make([]literal.LiteralKind, len(expr.Values))
		for i, item := range expr.Values {
			var err error
			if p, ok := item.(*Parameter); ok {
				if item, err = s.resolveScalar(p); err != nil {
					return err
				}
				if err = refuseUnsetElement(item, p.Name); err != nil {
					return err
				}
				if item, newTypes[i], err = typedValue(item); err != nil {
					return err
				}
			} else {
				if i < len(expr.ValuesTypes) {
					newTypes[i] = expr.ValuesTypes[i]
				} else if newTypes[i], err = valueTypeFor(item); err != nil {
					return err
				}
				if text, ok := item.(string); ok && newTypes[i] == literal.String {
					if item, err = s.Expand(text, params.EscapeNone); err != nil {
						return err
					}
				}
			}
			newValues[i] = item
		}
		expr.Values = newValues
		expr.ValuesTypes = newTypes
	}

	return nil
}

// escapeFor returns how a value is escaped in a string that the operator reads
// as a pattern.
func escapeFor(operator string) params.Escape {
	switch operator {
	case OpRegex, OpNotRegex:
		return params.EscapeRegex
	case OpLike, OpNotLike, OpILike, OpNotILike:
		return params.EscapeLike
	}
	return params.EscapeNone
}

func (s *bindState) walk(node *Node) error {
	if node == nil {
		return nil
	}
	if node.Expression != nil {
		if err := s.bindExpression(node.Expression); err != nil {
			return err
		}
	}
	if err := s.walk(node.Left); err != nil {
		return err
	}
	return s.walk(node.Right)
}

// BindParams walks a parsed AST and substitutes parameter placeholders with
// concrete values. It mutates the tree in place.
//
// values is a map from parameter names (without the '$' prefix) to concrete
// values. Positional parameters use string keys of digits (e.g. "1").
//
// ColumnRef{Name} puts a column in the place of the parameter. Unset removes
// the condition, with a not before it. When no condition stays, the query is one
// constant that is true.
//
// Returns an error if a referenced parameter is missing, if an extra param is
// supplied, or if a value has an unsupported type.
func BindParams(node *Node, values map[string]any) error {
	return BindParamsWithOptions(node, values, BindOptions{})
}

// BindOptions changes the behaviour of BindParamsWithOptions.
type BindOptions struct {
	// AllowUnused accepts a parameter that the query does not use. The
	// default is an error.
	AllowUnused bool
	// Interpolate replaces ${name} and ${name:modifier} in quoted strings.
	// $$ is a dollar sign. By default a string stays as it is.
	Interpolate bool
	// Modifiers has the modifiers for ${name:modifier}. When it is nil, the
	// registry of DefaultModifierRegistry is used.
	Modifiers *ModifierRegistry
}

// ColumnRef is a value for BindParams: the name of a column, not a string.
type ColumnRef = params.ColumnRef

// Unset is a value for BindParams: the parameter has no value, and
// BindParams removes its condition. It is not nil, which is the value null.
var Unset = params.UnsetType{}

// Modifier is how ${value:name} writes a value into a string. Name and Apply
// are necessary.
//
// Apply gets the value as the host gave it (it can be a slice) and returns
// the text. When Raw is false, the text is escaped for the operator of the
// condition. When it is true, the text goes into the string as it is: the
// modifier must do the escaping.
type Modifier = params.Modifier

// ModifierRegistry has the modifiers that a template can use. The zero value
// is an empty registry that is ready to use.
type ModifierRegistry = params.ModifierRegistry

// DefaultModifierRegistry returns a new registry with the built-in modifier
// raw, which writes a string with no escaping.
func DefaultModifierRegistry() *ModifierRegistry {
	return params.DefaultModifierRegistry()
}

// BindParamsWithOptions is BindParams with options.
func BindParamsWithOptions(node *Node, values map[string]any, opts BindOptions) error {
	state := &bindState{Binder: params.NewBinder(values, opts.Interpolate, opts.Modifiers)}
	if err := state.walk(node); err != nil {
		return err
	}
	if err := state.Finish(opts.AllowUnused); err != nil {
		return err
	}
	// Last, because an error must not leave a constant in the tree.
	for _, expr := range state.unset {
		bindUnset(expr)
	}
	if len(state.unset) > 0 {
		removeUnset(node)
	}
	return nil
}
