package matcher

import (
	"encoding/json"
	"strconv"
	"strings"
)

type Record struct {
	data map[string]any
}

func NewRecord(data map[string]any) *Record {
	return &Record{data: data}
}

func isProbablyJSONString(value any) bool {
	str, ok := value.(string)
	if !ok {
		return false
	}
	if strings.HasPrefix(str, "{") && strings.HasSuffix(str, "}") {
		return true
	}
	if strings.HasPrefix(str, "[") && strings.HasSuffix(str, "]") {
		return true
	}
	return false
}

// parseArrayIndex applies the index rule of the SQL generators: 1 to 9 ASCII
// digits, no sign. strconv.Atoi also accepts a "+" or "-" sign.
func parseArrayIndex(text string) (int, bool) {
	if len(text) == 0 || len(text) > 9 {
		return 0, false
	}
	for i := 0; i < len(text); i++ {
		if text[i] < '0' || text[i] > '9' {
			return 0, false
		}
	}
	idx, err := strconv.Atoi(text)
	return idx, err == nil
}

func extractPath(value any, path []string) any {
	current := value
	for _, key := range path {
		switch c := current.(type) {
		case []any:
			idx, ok := parseArrayIndex(key)
			if !ok || idx >= len(c) {
				return nil
			}
			current = c[idx]
		case map[string]any:
			v, exists := c[key]
			if !exists {
				return nil
			}
			current = v
		default:
			return nil
		}
	}
	return current
}

func (r *Record) GetValue(key Key) any {
	value, exists := r.data[key.Value]
	if !exists {
		return nil
	}

	if len(key.Path) == 0 {
		return value
	}

	if isProbablyJSONString(value) {
		var parsed any
		if err := json.Unmarshal([]byte(value.(string)), &parsed); err != nil {
			return nil
		}
		return extractPath(parsed, key.Path)
	}

	// extractPath accepts an object and an array. A native array at the root
	// of the path must not read as a missing value.
	switch value.(type) {
	case map[string]any, []any:
		return extractPath(value, key.Path)
	}
	return nil
}
