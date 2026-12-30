// Package common holds cross-dialect helpers shared by the clickhouse,
// postgresql, and starrocks generator packages.
package common

import "strings"

// boolOpPrecedence MUST match golang/parser.go's precedence table;
// drift is caught by fixture tests and e2e language-parity checks. The
// 2-entry map is duplicated here (rather than imported from parser) so
// generator helpers have no parser import and public_api.go does not
// need a matching entry.
var boolOpPrecedence = map[string]int{"and": 2, "or": 1}

func precedence(op string) int { return boolOpPrecedence[op] }

// Fragments is SQL text in parts. A join of two texts copies only the list of
// the parts, so the cost of a long chain of conditions is linear.
type Fragments []string

// NewFragments returns the parts of one text. An empty text has no parts.
func NewFragments(text string) Fragments {
	if text == "" {
		return nil
	}
	return Fragments{text}
}

func (f Fragments) String() string {
	return strings.Join(f, "")
}

func (f Fragments) isMultiline() bool {
	for _, part := range f {
		if strings.Contains(part, "\n") {
			return true
		}
	}
	return false
}

// parenthesize puts the text in parens after prefix. When format is true and
// the text spans multiple lines, the paren block is emitted across lines and
// every internal line is re-indented by one indentUnit. Depth accumulates
// naturally across nested blocks.
func (f Fragments) parenthesize(prefix, indentUnit string, format bool) Fragments {
	start, end := prefix+"(", ")"
	multiline := format && f.isMultiline()
	if multiline {
		start, end = start+"\n"+indentUnit, "\n)"
	}
	result := append(make(Fragments, 0, len(f)+2), start)
	for _, part := range f {
		if multiline {
			part = strings.ReplaceAll(part, "\n", "\n"+indentUnit)
		}
		result = append(result, part)
	}
	return append(result, end)
}

// wrapChild puts a child in parens iff its effective bool operator has strictly
// lower SQL precedence than the parent's. Atoms (childOp == "") are never
// wrapped.
func wrapChild(child Fragments, childOp, parentOp, indentUnit string, format bool) Fragments {
	if childOp == "" || precedence(childOp) >= precedence(parentOp) {
		return child
	}
	return child.parenthesize("", indentUnit, format)
}

// JoinConditions joins two conditions with a bool operator. leftOp and rightOp
// are the effective operators of the two conditions. It can change left.
func JoinConditions(left, right Fragments, leftOp, rightOp, parentOp, sqlOp, indentUnit string, format bool) Fragments {
	left = wrapChild(left, leftOp, parentOp, indentUnit, format)
	right = wrapChild(right, rightOp, parentOp, indentUnit, format)
	space := " "
	if format && (leftOp != "" || rightOp != "" || left.isMultiline() || right.isMultiline()) {
		space = "\n"
	}
	return append(append(left, space+sqlOp+" "), right...)
}

// Negate puts NOT before a condition.
func Negate(text Fragments, indentUnit string, format bool) Fragments {
	return text.parenthesize("NOT ", indentUnit, format)
}
