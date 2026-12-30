package common

import "strings"

// LongestPrefix returns the largest number of segments that the name of a
// column can have. A long path does not need a check of each of its prefixes.
func LongestPrefix[C any](segments []string, columns map[string]C) int {
	if len(segments) <= 8 {
		return len(segments)
	}
	// A segment can have a dot in it, so a name can have less segments.
	dots := 0
	for name := range columns {
		dots = max(dots, strings.Count(name, "."))
	}
	return min(len(segments), dots+1)
}
