package flyql

import (
	"runtime"
	"strings"
	"testing"
)

// allocatedBytes returns the number of bytes that fn allocates.
func allocatedBytes(fn func()) uint64 {
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	fn()
	runtime.ReadMemStats(&after)
	return after.TotalAlloc - before.TotalAlloc
}

// The parser must not copy the accumulated token on each character. With
// per-character string concatenation, a token of n bytes allocates
// approximately n*n/2 bytes (20 GB for the 200,000-byte tokens below).
func TestParserLongTokenAllocationIsLinear(t *testing.T) {
	const size = 200_000
	const maxAllocated = 512 << 20
	long := strings.Repeat("a", size)

	tests := []struct {
		name  string
		query string
	}{
		{"single quoted value", "message='" + long + "'"},
		{"double quoted value", `message="` + long + `"`},
		{"unquoted value", "message=" + long},
		{"key", long + "=1"},
		{"quoted key segment", `message."` + long + `"=1`},
		{"in list value", "message in ['" + long + "']"},
		{"transformer argument", `message|split("` + long + `")="x"`},
		{"parameter", "message=$" + long},
		{"in list parameter", "message in [$" + long + "]"},
		{"function parameter", "ts > startOf($" + long + ")"},
		{"transformer unquoted argument", "message|split(" + long + `)="x"`},
		{"operator run", "message" + strings.Repeat("=", size) + "1"},
		{"function duration", "ts > ago(" + strings.Repeat("1", size) + "s)"},
		{"function quoted argument", "ts > startOf('" + long + "')"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			allocated := allocatedBytes(func() {
				// Some of the queries are invalid. Only the cost is tested.
				_, _ = Parse(tt.query)
			})
			if allocated > maxAllocated {
				t.Errorf("Parse allocated %d bytes for a %d-byte token, want at most %d", allocated, size, maxAllocated)
			}
		})
	}
}

func TestTokenizeLongTokenAllocationIsLinear(t *testing.T) {
	const size = 200_000
	const maxAllocated = 512 << 20
	query := "message='" + strings.Repeat("a", size) + "'"

	allocated := allocatedBytes(func() {
		if _, err := Tokenize(query, "query"); err != nil {
			t.Fatalf("Tokenize failed: %v", err)
		}
	})
	if allocated > maxAllocated {
		t.Errorf("Tokenize allocated %d bytes for a %d-byte token, want at most %d", allocated, size, maxAllocated)
	}
}

func TestParserLongTokenValueIsKept(t *testing.T) {
	long := strings.Repeat("é", 50_000)

	result, err := Parse("message='" + long + "'")
	if err != nil {
		t.Fatalf("Parse failed: %v", err)
	}
	expr := firstExpression(result.Root)
	if expr == nil {
		t.Fatal("no expression in the parsed tree")
	}
	if got, ok := expr.Value.(string); !ok || got != long {
		t.Errorf("parsed value = %T with %d bytes, want a string with %d bytes", expr.Value, len(got), len(long))
	}
}

func TestParserLongOperatorRunIsRejected(t *testing.T) {
	_, err := Parse("message" + strings.Repeat("=", 1000) + "1")
	if err == nil {
		t.Fatal("expected an error for a long run of operator characters")
	}
	if !strings.Contains(err.Error(), "unknown operator") {
		t.Errorf("error = %q, want it to contain %q", err.Error(), "unknown operator")
	}
}

// The builders must give the same text as the string concatenation that they
// replaced, for each token kind.
func TestParserTokenTextIsKept(t *testing.T) {
	result, err := Parse(`msg."a.b c"|split("x\ty")='v' and n in ['p', 'q'] and ts > ago(1h30m)`)
	if err != nil {
		t.Fatalf("Parse failed: %v", err)
	}

	var exprs []*Expression
	var walk func(n *Node)
	walk = func(n *Node) {
		if n == nil {
			return
		}
		if n.Expression != nil {
			exprs = append(exprs, n.Expression)
		}
		walk(n.Left)
		walk(n.Right)
	}
	walk(result.Root)
	if len(exprs) != 3 {
		t.Fatalf("got %d expressions, want 3", len(exprs))
	}

	key := exprs[0].Key
	if len(key.Segments) != 2 || key.Segments[0] != "msg" || key.Segments[1] != "a.b c" {
		t.Errorf("key segments = %q, want [msg, a.b c]", key.Segments)
	}
	if len(key.Transformers) != 1 || key.Transformers[0].Name != "split" {
		t.Fatalf("transformers = %+v, want one split transformer", key.Transformers)
	}
	if args := key.Transformers[0].Arguments; len(args) != 1 || args[0] != "x\ty" {
		t.Errorf("transformer arguments = %q, want [x<TAB>y]", args)
	}
	if exprs[0].Value != "v" {
		t.Errorf("value = %q, want v", exprs[0].Value)
	}

	if values := exprs[1].Values; len(values) != 2 || values[0] != "p" || values[1] != "q" {
		t.Errorf("in list values = %q, want [p, q]", values)
	}

	call, ok := exprs[2].Value.(*FunctionCall)
	if !ok {
		t.Fatalf("function value = %T, want *FunctionCall", exprs[2].Value)
	}
	want := []Duration{{Value: 1, Unit: "h"}, {Value: 30, Unit: "m"}}
	if len(call.DurationArgs) != len(want) {
		t.Fatalf("durations = %+v, want %+v", call.DurationArgs, want)
	}
	for i := range want {
		if call.DurationArgs[i] != want[i] {
			t.Errorf("duration %d = %+v, want %+v", i, call.DurationArgs[i], want[i])
		}
	}
}

func TestTokenizeTokenTextIsKept(t *testing.T) {
	tokens, err := Tokenize("message='héllo' and count>10", "query")
	if err != nil {
		t.Fatalf("Tokenize failed: %v", err)
	}
	text := ""
	for _, token := range tokens {
		text += token.Text
		if token.End-token.Start != len([]rune(token.Text)) {
			t.Errorf("token %q has range %d..%d", token.Text, token.Start, token.End)
		}
	}
	if text != "message='héllo' and count>10" {
		t.Errorf("joined token text = %q", text)
	}
}
