package params

import (
	"errors"
	"fmt"
	"math"
	"math/big"
	"reflect"
	"strconv"
	"unicode/utf8"
)

// The limits of one bind. A short query can use a long list or a long text many
// times.
const (
	maxListItems = 100_000
	maxValueText = 10_000_000
)

// Binder has the values of the parameters, and knows which of them the query
// uses.
type Binder struct {
	values        map[string]any
	interpolate   bool
	modifiers     *ModifierRegistry
	consumed      map[string]bool
	maxPositional int
	references    int
	templateText  int
	listItems     int
	valueText     int
}

// NewBinder returns a Binder. With no registry, it uses the default one.
func NewBinder(values map[string]any, interpolate bool, modifiers *ModifierRegistry) *Binder {
	if modifiers == nil {
		modifiers = DefaultModifierRegistry()
	}
	return &Binder{
		values:      values,
		interpolate: interpolate,
		modifiers:   modifiers,
		consumed:    make(map[string]bool),
	}
}

// Resolve looks up a value, marks it as used and keeps the largest index.
func (b *Binder) Resolve(name string, positional bool) (any, error) {
	if positional {
		// Atoi returns the largest int for an index that is too large. Such an
		// index always has an index before it that has no value.
		if idx, _ := strconv.Atoi(name); idx > b.maxPositional {
			b.maxPositional = idx
		}
	}
	v, err := b.lookup(name)
	if err != nil {
		return nil, err
	}
	return v, b.ChargeText(v)
}

// ChargeText counts the text of a value each time the query uses it.
func (b *Binder) ChargeText(value any) error {
	// SQL has all digits of a number: 1e308 has 309 of them. A decimal digit
	// is more than three bits.
	switch v := value.(type) {
	case ColumnRef:
		b.valueText += utf8.RuneCountInString(v.Name)
	case *big.Int:
		if v != nil {
			b.valueText += v.BitLen() / 3
		}
	default:
		// A host can define its own string type.
		switch r := reflect.ValueOf(value); r.Kind() {
		case reflect.String:
			b.valueText += utf8.RuneCountInString(r.String())
		case reflect.Float32, reflect.Float64:
			b.valueText += exponent(r.Float()) / 3
		}
	}
	if b.valueText > maxValueText {
		return fmt.Errorf("parameter values are too long: the limit is %d characters", maxValueText)
	}
	return nil
}

func exponent(value float64) int {
	_, exp := math.Frexp(value)
	return max(exp, -exp)
}

// ResolveList looks up the value of a whole list. It counts the items before
// the copy of the list. The second result is false when the value is not a
// list.
func (b *Binder) ResolveList(name string, positional bool) (any, bool, error) {
	v, err := b.Resolve(name, positional)
	if err != nil || !isArray(v) {
		return v, false, err
	}
	if err := b.chargeList(v); err != nil {
		return nil, false, err
	}
	return v, true, nil
}

// chargeList counts the items of a list each time the query uses it.
func (b *Binder) chargeList(list any) error {
	if b.listItems += reflect.ValueOf(list).Len(); b.listItems > maxListItems {
		return fmt.Errorf("too many items in list parameters: the limit is %d", maxListItems)
	}
	return nil
}

func (b *Binder) lookup(name string) (any, error) {
	v, ok := b.values[name]
	if !ok {
		return nil, fmt.Errorf("unbound parameter: $%s", name)
	}
	b.consumed[name] = true
	return v, nil
}

// ResolveScalar looks up a value in a position that does not accept a list.
func (b *Binder) ResolveScalar(name string, positional bool) (any, error) {
	v, err := b.Resolve(name, positional)
	if err != nil {
		return nil, err
	}
	if isArray(v) {
		return nil, fmt.Errorf("array value for scalar parameter: $%s", name)
	}
	return v, nil
}

// ResolvePlain looks up a value in a position that accepts only a plain
// scalar.
func (b *Binder) ResolvePlain(name string, positional bool) (any, error) {
	v, err := b.ResolveScalar(name, positional)
	if err != nil {
		return nil, err
	}
	return v, refuseMarker(v, name)
}

// ResolveArgument looks up the value of an argument of a transformer or a
// renderer. kind is the word for the error message.
func (b *Binder) ResolveArgument(kind, name string, positional bool) (any, error) {
	v, err := b.Resolve(name, positional)
	if err != nil {
		return nil, err
	}
	if err := refuseMarker(v, name); err != nil {
		return nil, err
	}
	bound, ok := argumentValue(v)
	if !ok {
		return nil, fmt.Errorf("%s argument parameter must be a scalar: $%s", kind, name)
	}
	return bound, nil
}

// Expand replaces the references in a quoted string. The values are not read
// again.
func (b *Binder) Expand(text string, escape Escape) (string, error) {
	if !b.interpolate {
		return text, nil
	}
	w := &writer{escape: escape}
	for _, part := range Scan(text) {
		if part.Err != "" {
			return "", errors.New(part.Err)
		}
		if part.Name == "" {
			if err := w.write(part.Text); err != nil {
				return "", err
			}
			continue
		}
		if b.references++; b.references > maxTemplateReferences {
			return "", fmt.Errorf("too many template references: the limit is %d", maxTemplateReferences)
		}
		value, err := b.lookup(part.Name)
		if err != nil {
			return "", err
		}
		if isArray(value) {
			// Before the copy of the list.
			if err := b.chargeList(value); err != nil {
				return "", err
			}
		}
		items, ok := ArrayItems(value)
		if !ok {
			items = []any{value}
		}
		for _, item := range items {
			if err := refuseMarker(item, part.Name); err != nil {
				return "", err
			}
		}
		piece, err := write(w, part, value, b.modifiers)
		if err != nil {
			return "", err
		}
		if b.templateText += utf8.RuneCountInString(piece); b.templateText > maxTemplateText {
			return "", fmt.Errorf("template values are too long: the limit is %d characters", maxTemplateText)
		}
	}
	return w.text.String(), nil
}

// Finish checks the names after the binding.
func (b *Binder) Finish(allowUnused bool) error {
	if !allowUnused {
		for name := range b.values {
			if !b.consumed[name] {
				return fmt.Errorf("unused parameter: %s", name)
			}
		}
	}
	// Every positional index from 1 to the largest must have a value.
	for i := 1; i <= b.maxPositional; i++ {
		if _, ok := b.values[strconv.Itoa(i)]; !ok {
			return fmt.Errorf("unbound parameter: $%d", i)
		}
	}
	return nil
}

// IsQuoted reports if the argument with the given index was in quotes. A host
// that builds arguments does not say which strings are in quotes.
func IsQuoted(quoted []bool, index int) bool {
	return index >= len(quoted) || quoted[index]
}

// isArray reports if a value is a slice or an array. A []byte is not a list of
// values.
func isArray(value any) bool {
	t := reflect.TypeOf(value)
	return t != nil && (t.Kind() == reflect.Slice || t.Kind() == reflect.Array) && t.Elem().Kind() != reflect.Uint8
}

// ArrayItems returns the elements of a slice or an array.
func ArrayItems(value any) ([]any, bool) {
	if items, ok := value.([]any); ok {
		return items, true
	}
	if !isArray(value) {
		return nil, false
	}
	v := reflect.ValueOf(value)
	items := make([]any, v.Len())
	for i := range items {
		items[i] = v.Index(i).Interface()
	}
	return items, true
}

// argumentValue converts a value to the types that the parser gives to the
// arguments of a transformer: string, int and
// float64.
func argumentValue(value any) (any, bool) {
	if b, ok := value.(*big.Int); ok {
		if b == nil || !b.IsInt64() {
			return nil, false
		}
		value = b.Int64()
	}
	v := reflect.ValueOf(value)
	switch v.Kind() {
	case reflect.String:
		return v.String(), true
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return int(v.Int()), true
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64:
		if v.Uint() > math.MaxInt {
			return nil, false
		}
		return int(v.Uint()), true
	case reflect.Float32, reflect.Float64:
		return v.Float(), true
	}
	return nil, false
}
