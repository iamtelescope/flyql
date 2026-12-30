package params

import (
	"errors"
	"strings"
)

// The limits of one bind. A short template can repeat a long value many
// times.
const (
	maxTemplateReferences = 1000
	maxTemplateText       = 1_000_000
)

// regexState is a position in a regular expression. Only in regexText and
// after "(" is an escaped value text: in all other positions it changes the
// expression.
type regexState int

const (
	regexText        regexState = iota
	regexEscape                 // after a backslash
	regexNumber                 // \1, \012: a digit after it is a part of it
	regexHex                    // \x41
	regexProperty               // \p, before the name
	regexControl                // \c, before the letter
	regexNameBrace              // \x{41}, \p{Greek}
	regexQuote                  // \Q...\E
	regexQuoteEscape            // after a backslash in \Q...\E
	regexRepeat                 // {2,3}
	regexParen                  // after "("
	regexEmptyParen             // after "(" and an empty value
	regexGroup                  // (?i), (?:
	regexGroupName              // (?P<name>, (?<name>
	// After (?x) and other options of PostgreSQL that change the syntax. The
	// position stays to the end of the pattern.
	regexOptions
	regexComment      // (?#...)
	regexClassStart   // after "["
	regexClassFirst   // after "[^"
	regexClass        // [...]
	regexClassEscape  // after a backslash in a class
	regexClassBracket // after "[" in a class
	regexClassName    // [:alpha:]
	regexClassNameEnd // after the second ":"
	// After "[." or "[=" in a class. For RE2 this is text and for PostgreSQL
	// it is not, so the end of the class is not known. The position stays to
	// the end.
	regexClassCollation
)

var errInsideRegex = errors.New("a template value cannot be inside [...], {...}, (?...) or an escape sequence of the regex")

func isDigit(c rune) bool {
	return c >= '0' && c <= '9'
}

func isHexDigit(c rune) bool {
	return isDigit(c) || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F'
}

// next returns the position after c. The rules are for RE2 and for PostgreSQL
// together: where they are different, the position is not text.
func (s regexState) next(c rune) regexState {
	switch s {
	case regexEscape:
		switch {
		case isDigit(c):
			return regexNumber
		case c == 'x' || c == 'u' || c == 'U':
			return regexHex
		case c == 'p' || c == 'P':
			return regexProperty
		case c == 'c':
			return regexControl
		case c == 'Q':
			return regexQuote
		}
		return regexText
	case regexProperty:
		if c == '{' {
			return regexNameBrace
		}
		return regexText
	case regexControl:
		return regexText
	case regexNameBrace:
		return after(c == '}', regexText, s)
	case regexQuote, regexQuoteEscape:
		if c == '\\' {
			return regexQuoteEscape
		}
		return after(s == regexQuoteEscape && c == 'E', regexText, regexQuote)
	case regexOptions, regexClassCollation:
		return s
	case regexGroup:
		switch c {
		case '#':
			return regexComment
		case 'b', 'e', 'q', 'x':
			return regexOptions
		case 'P', '<':
			return regexGroupName
		}
		return after(strings.ContainsRune(":=!>)", c), regexText, s)
	case regexGroupName:
		return after(strings.ContainsRune(":=!>)", c), regexText, s)
	case regexComment:
		return after(c == ')', regexText, s)
	case regexClassEscape:
		return regexClass
	case regexClassStart:
		if c == '^' {
			return regexClassFirst
		}
		if c == ']' {
			return regexClass
		}
		return nextInClass(c)
	case regexClassFirst:
		if c == ']' {
			return regexClass
		}
		return nextInClass(c)
	case regexClass:
		return nextInClass(c)
	case regexClassBracket:
		switch c {
		case ':':
			return regexClassName
		case '.', '=':
			return regexClassCollation
		}
		return nextInClass(c)
	case regexClassName, regexClassNameEnd:
		if s == regexClassNameEnd && c == ']' {
			return regexClass
		}
		return after(c == ':', regexClassNameEnd, regexClassName)
	case regexNumber:
		if isDigit(c) {
			return s
		}
	case regexHex:
		if c == '{' {
			return regexNameBrace
		}
		if isHexDigit(c) {
			return s
		}
	case regexRepeat:
		if isDigit(c) || c == ',' {
			return s
		}
	case regexParen:
		if c == '?' {
			return regexGroup
		}
	}
	switch c {
	case '\\':
		return regexEscape
	case '[':
		return regexClassStart
	case '{':
		return regexRepeat
	case '(':
		return regexParen
	}
	return regexText
}

func nextInClass(c rune) regexState {
	switch c {
	case ']':
		return regexText
	case '\\':
		return regexClassEscape
	case '[':
		return regexClassBracket
	}
	return regexClass
}

func after(condition bool, yes, no regexState) regexState {
	if condition {
		return yes
	}
	return no
}

// writer builds the text of one template. It knows the position in the
// pattern, so that it does not read the text again for each reference.
type writer struct {
	escape Escape
	text   strings.Builder
	last   byte
	state  regexState
}

// write adds a piece of the pattern.
func (w *writer) write(piece string) error {
	if piece == "" {
		return nil
	}
	if w.escape == EscapeLike && w.last == '\\' && (piece[0] == '%' || piece[0] == '_') {
		// A LIKE pattern has no form for the text "\" before a wildcard.
		return errors.New("a backslash before a wildcard changes the like pattern")
	}
	if w.state == regexEmptyParen && piece[0] == '?' {
		// The empty value would make "(?" of "(${v}?".
		return errInsideRegex
	}
	if w.escape == EscapeRegex {
		for _, c := range piece {
			w.state = w.state.next(c)
		}
	}
	w.text.WriteString(piece)
	w.last = piece[len(piece)-1]
	return nil
}

// writeValue escapes a value for the operator and adds it. It returns the
// added text.
func (w *writer) writeValue(text string) (string, error) {
	switch w.state {
	case regexText, regexParen, regexEmptyParen:
	case regexEscape:
		// A second backslash changes the meaning of the escaped value.
		return "", errors.New("a backslash before a template value changes the regex")
	case regexOptions:
		return "", errors.New("a template value cannot be used with the regex options b, e, q and x")
	default:
		return "", errInsideRegex
	}
	piece := w.escape.apply(text)
	if piece == "" && w.state == regexParen {
		w.state = regexEmptyParen
	}
	return piece, w.write(piece)
}
