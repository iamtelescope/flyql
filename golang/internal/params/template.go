// Package params has the parts of parameter binding that the filter (package
// flyql) and the columns expression (package columns) share.
package params

import (
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"
)

const namePattern = `[A-Za-z_][A-Za-z0-9_]*`

var (
	nameRe         = regexp.MustCompile(`^` + namePattern)
	wholeNameRe    = regexp.MustCompile(`^` + namePattern + `$`)
	referenceRe    = regexp.MustCompile(`^(` + namePattern + `)(?::(` + namePattern + `))?$`)
	regexSpecialRe = regexp.MustCompile(`[\\.+*?()\[\]{}|^$]`)
	likeSpecialRe  = regexp.MustCompile(`[%_]`)
)

// Part is a part of a template: a text, a reference or an error. In a
// reference, Name is set. In an error, Err is set.
type Part struct {
	Text     string
	Name     string
	Modifier string
	// Start is the byte offset of a reference in the string.
	Start int
	// End is the byte offset after a reference.
	End int
	Err string
}

// Scan splits a string into its text, its references and its errors.
func Scan(text string) []Part {
	var parts []Part
	var literal strings.Builder
	pos := 0
	for pos < len(text) {
		next := strings.IndexByte(text[pos:], '$')
		if next == -1 {
			break
		}
		dollar := pos + next
		literal.WriteString(text[pos:dollar])
		pos = dollar + 1
		if strings.HasPrefix(text[pos:], "$") {
			literal.WriteByte('$')
			pos++
			continue
		}
		var part Part
		if strings.HasPrefix(text[pos:], "{") {
			size := strings.IndexByte(text[pos:], '}')
			if size == -1 {
				part = Part{Err: "unclosed ${ in string template"}
				pos = len(text)
			} else {
				match := referenceRe.FindStringSubmatch(text[pos+1 : pos+size])
				pos += size + 1
				if match != nil {
					part = Part{Name: match[1], Modifier: match[2], Start: dollar, End: pos}
				} else {
					part = Part{Err: "invalid template reference: " + text[dollar:pos]}
				}
			}
		} else {
			name := nameRe.FindString(text[pos:])
			if name == "" {
				literal.WriteByte('$')
				continue
			}
			pos += len(name)
			part = Part{Err: fmt.Sprintf("bare $%s in string: write ${%s} or $$%s", name, name, name)}
		}
		if literal.Len() > 0 {
			parts = append(parts, Part{Text: literal.String()})
			literal.Reset()
		}
		parts = append(parts, part)
	}
	literal.WriteString(text[pos:])
	if literal.Len() > 0 {
		parts = append(parts, Part{Text: literal.String()})
	}
	return parts
}

// Reference is a correct reference in a string. Start and End are its
// position in the string, in code points.
type Reference struct {
	Name  string
	Start int
	End   int
	size  int
}

// InSource reports if the position in the string is also the position in the
// source, after the opening quote. start and end are the range of the string
// with its quotes. When the string has an escape sequence, the positions are
// not the same.
func (r Reference) InSource(start, end int) bool {
	return end-start == r.size+2
}

// References returns the correct references in a string.
func References(text string) []Reference {
	var refs []Reference
	size := utf8.RuneCountInString(text)
	start, pos := 0, 0
	for _, part := range Scan(text) {
		if part.Name != "" {
			start += utf8.RuneCountInString(text[pos:part.Start])
			pos = part.Start
			refs = append(refs, Reference{Name: part.Name, Start: start, End: start + part.End - part.Start, size: size})
		}
	}
	return refs
}

// Escape says how to escape a value for the operator of the condition.
type Escape int

const (
	EscapeNone Escape = iota
	EscapeRegex
	EscapeLike
)

// apply escapes a value. In a LIKE pattern a backslash escapes only "%" and
// "_", and all other backslashes are text, so a backslash gets no escape.
func (e Escape) apply(text string) string {
	switch e {
	case EscapeRegex:
		return regexSpecialRe.ReplaceAllString(text, `\$0`)
	case EscapeLike:
		return likeSpecialRe.ReplaceAllString(text, `\$0`)
	}
	return text
}

// Modifier is how ${value:name} writes a value into a string.
//
// Apply gets the value as the host gave it (it can be a slice) and returns
// the text. When Raw is false, the text is escaped for the operator of the
// condition. When it is true, the text goes into the string as it is: the
// modifier must do the escaping.
type Modifier struct {
	Name  string
	Raw   bool
	Apply func(value any) (string, error)
}

// ModifierRegistry has the modifiers that a template can use. The zero value
// is an empty registry that is ready to use.
type ModifierRegistry struct {
	modifiers map[string]Modifier
	names     []string
}

// Get returns the modifier with the given name.
func (r *ModifierRegistry) Get(name string) (Modifier, bool) {
	if r == nil {
		return Modifier{}, false
	}
	m, ok := r.modifiers[name]
	return m, ok
}

// Register adds a modifier. It returns an error for a name that is not
// correct or that the registry has, and for a modifier with no Apply.
func (r *ModifierRegistry) Register(m Modifier) error {
	if !wholeNameRe.MatchString(m.Name) {
		return fmt.Errorf("invalid modifier name: '%s'", m.Name)
	}
	if m.Apply == nil {
		return fmt.Errorf("modifier '%s' has no Apply function", m.Name)
	}
	if _, exists := r.modifiers[m.Name]; exists {
		return fmt.Errorf("modifier '%s' is already registered", m.Name)
	}
	if r.modifiers == nil {
		r.modifiers = make(map[string]Modifier)
	}
	r.modifiers[m.Name] = m
	r.names = append(r.names, m.Name)
	return nil
}

// Names returns the names in the order of registration.
func (r *ModifierRegistry) Names() []string {
	if r == nil {
		return []string{}
	}
	return append([]string{}, r.names...)
}

// DefaultModifierRegistry returns a new registry with the built-in modifier
// raw.
func DefaultModifierRegistry() *ModifierRegistry {
	r := &ModifierRegistry{}
	_ = r.Register(Modifier{Name: "raw", Raw: true, Apply: stringValue})
	return r
}

// errNotString tells render that the value is not a string. The message
// needs the name of the parameter, which Apply does not know.
var errNotString = fmt.Errorf("template value must be a string")

func stringValue(value any) (string, error) {
	text, ok := value.(string)
	if !ok {
		return "", errNotString
	}
	return text, nil
}

// write adds the text that replaces a reference to w, and returns it.
func write(w *writer, ref Part, value any, registry *ModifierRegistry) (string, error) {
	modifier := Modifier{Apply: stringValue}
	if ref.Modifier != "" {
		var ok bool
		if modifier, ok = registry.Get(ref.Modifier); !ok {
			return "", fmt.Errorf("unknown template modifier: %s", ref.Modifier)
		}
	}
	text, err := modifier.Apply(value)
	if err == errNotString {
		return "", fmt.Errorf("template value must be a string: $%s", ref.Name)
	}
	if err != nil {
		return "", err
	}
	if modifier.Raw {
		return text, w.write(text)
	}
	return w.writeValue(text)
}
