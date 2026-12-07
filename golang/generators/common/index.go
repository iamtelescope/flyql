package common

import (
	"fmt"
	"strconv"
)

const maxIndexDigits = 9

func isIndexText(text string) bool {
	if len(text) == 0 || len(text) > maxIndexDigits {
		return false
	}
	for i := 0; i < len(text); i++ {
		if text[i] < '0' || text[i] > '9' {
			return false
		}
	}
	return true
}

// ParseArrayIndex parses an array index of a key. An index is 1 to 9 ASCII
// digits: no sign, no space. Python and JavaScript use the same rule.
func ParseArrayIndex(text string) (int, error) {
	if !isIndexText(text) {
		return 0, fmt.Errorf("invalid array index: %s", text)
	}
	return strconv.Atoi(text)
}

// ParseCanonicalIndex is ParseArrayIndex without leading zeros: "7" is an
// index, "007" is not. A JSON path uses it, because there "007" is a key.
func ParseCanonicalIndex(text string) (int, error) {
	if !isIndexText(text) || (len(text) > 1 && text[0] == '0') {
		return 0, fmt.Errorf("invalid index: %s", text)
	}
	return strconv.Atoi(text)
}
