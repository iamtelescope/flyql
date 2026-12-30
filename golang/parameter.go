package flyql

// Parameter is a placeholder ($name, ${name} or $1) for a value that
// BindParams puts into the tree.
type Parameter struct {
	Name       string `json:"name"`
	Positional bool   `json:"positional"`
}

// isParameterNameChar reports if the character can be in the name of a
// parameter: an ASCII letter, an ASCII digit or "_".
func isParameterNameChar(c rune) bool {
	return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '_'
}

// newParameter makes a parameter from the text of its name. For an invalid
// name, it returns the message and the code of the error.
func newParameter(name string) (param *Parameter, message string, code int) {
	if name == "" {
		return nil, "empty parameter name", errEmptyParameterName
	}
	positional := name[0] >= '0' && name[0] <= '9'
	if positional {
		zero := true
		for _, ch := range name {
			if ch < '0' || ch > '9' {
				return nil, "invalid parameter name", errInvalidParameterName
			}
			zero = zero && ch == '0'
		}
		if zero {
			return nil, "positional parameters are 1-indexed", errParameterZeroIndex
		}
	}
	return &Parameter{Name: name, Positional: positional}, "", 0
}
