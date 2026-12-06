package flyql_test

import (
	"encoding/json"
	"math/rand"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v2"
	"github.com/iamtelescope/flyql/golang/v2/columns"
)

type keyFormatCase struct {
	Name     string   `json:"name"`
	Segments []string `json:"segments"`
	Expected string   `json:"expected"`
}

func loadKeyFormatCases(t *testing.T) []keyFormatCase {
	t.Helper()
	_, file, _, _ := runtime.Caller(0)
	path := filepath.Join(filepath.Dir(file), "..", "tests-data", "core", "key_format.json")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	var suite struct {
		Tests []keyFormatCase `json:"tests"`
	}
	if err := json.Unmarshal(data, &suite); err != nil {
		t.Fatalf("parse %s: %v", path, err)
	}
	return suite.Tests
}

func queryKeys(t *testing.T, text string) [][]string {
	t.Helper()
	result, err := flyql.Parse(text)
	if err != nil {
		t.Fatalf("query %q does not parse: %v", text, err)
	}
	var keys [][]string
	stack := []*flyql.Node{result.Root}
	for len(stack) > 0 {
		node := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if node == nil {
			continue
		}
		if node.Expression != nil {
			keys = append(keys, node.Expression.Key.Segments)
		}
		stack = append(stack, node.Left, node.Right)
	}
	return keys
}

func columnsKeys(t *testing.T, text string) [][]string {
	t.Helper()
	parsed, err := columns.Parse(text, columns.Capabilities{Transformers: true})
	if err != nil {
		t.Fatalf("columns %q do not parse: %v", text, err)
	}
	keys := make([][]string, len(parsed))
	for i, col := range parsed {
		keys[i] = col.Segments
	}
	return keys
}

func hasKey(keys [][]string, segments []string) bool {
	for _, key := range keys {
		if reflect.DeepEqual(key, segments) {
			return true
		}
	}
	return false
}

func assertKeyRoundTrip(t *testing.T, segments []string) {
	t.Helper()
	text := flyql.FormatKey(segments)
	key, err := flyql.ParseKey(text, 0)
	if err != nil {
		t.Fatalf("key %q does not parse: %v", text, err)
	}
	if !reflect.DeepEqual(key.Segments, segments) {
		t.Fatalf("ParseKey(%q) = %q, want %q", text, key.Segments, segments)
	}
	for _, query := range []string{text + " = 1", text + "=1", "a=1 and " + text + "=1"} {
		if !hasKey(queryKeys(t, query), segments) {
			t.Fatalf("query %q does not have the key %q", query, segments)
		}
	}
	for _, cols := range []string{text, text + "|upper as x", "a, " + text + " as y"} {
		if !hasKey(columnsKeys(t, cols), segments) {
			t.Fatalf("columns %q do not have the key %q", cols, segments)
		}
	}
}

func TestSharedKeyFormat(t *testing.T) {
	for _, tc := range loadKeyFormatCases(t) {
		t.Run(tc.Name, func(t *testing.T) {
			if got := flyql.FormatKey(tc.Segments); got != tc.Expected {
				t.Fatalf("FormatKey(%q) = %q, want %q", tc.Segments, got, tc.Expected)
			}
			for _, segment := range tc.Segments {
				if got, want := flyql.FormatKeySegment(segment), flyql.FormatKey([]string{segment}); got != want {
					t.Errorf("FormatKeySegment(%q) = %q, want %q", segment, got, want)
				}
			}
			if len(tc.Segments) > 0 {
				assertKeyRoundTrip(t, tc.Segments)
			}
		})
	}
}

func TestKeyRoundTripOfRandomSegments(t *testing.T) {
	alphabet := strings.Split("ab1_-/:@. '\"\\\n\t\r|,=()><!~%*[]#$&;{}`?+^", "")
	alphabet = append(alphabet, "д", "😀", "é", "\x00", "\x1f", "not", "and", "in")
	rng := rand.New(rand.NewSource(20261206))
	for n := 0; n < 3000; n++ {
		segments := make([]string, 1+rng.Intn(4))
		for i := range segments {
			var b strings.Builder
			for j := rng.Intn(7); j > 0; j-- {
				b.WriteString(alphabet[rng.Intn(len(alphabet))])
			}
			segments[i] = b.String()
		}
		assertKeyRoundTrip(t, segments)
	}
}
