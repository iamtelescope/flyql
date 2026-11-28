package flyql

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

type keyTestFile struct {
	Version     string        `json:"version"`
	Description string        `json:"description"`
	TestSuite   string        `json:"test_suite"`
	Tests       []keyTestCase `json:"tests"`
}

type keyTestCase struct {
	Name           string       `json:"name"`
	Input          string       `json:"input"`
	ExpectedResult string       `json:"expected_result"`
	ExpectedKey    *expectedKey `json:"expected_key,omitempty"`
	ExpectedError  string       `json:"expected_error_message,omitempty"`
}

type expectedKey struct {
	Segments       []string `json:"segments"`
	QuotedSegments []bool   `json:"quoted_segments"`
	IsSegmented    bool     `json:"is_segmented"`
	Raw            string   `json:"raw"`
}

func TestKey(t *testing.T) {
	data, err := os.ReadFile(filepath.Join(getTestDataDir(), "key.json"))
	if err != nil {
		t.Fatalf("failed to read test data: %v", err)
	}

	var testFile keyTestFile
	if err := json.Unmarshal(data, &testFile); err != nil {
		t.Fatalf("failed to parse test data: %v", err)
	}

	for _, tc := range testFile.Tests {
		t.Run(tc.Name, func(t *testing.T) {
			key, err := ParseKey(tc.Input, 0)

			if tc.ExpectedResult == "error" {
				if err == nil {
					t.Errorf("expected error but got none")
				}
				return
			}

			if err != nil {
				t.Errorf("unexpected error: %v", err)
				return
			}

			if tc.ExpectedKey == nil {
				return
			}

			if len(key.Segments) != len(tc.ExpectedKey.Segments) {
				t.Errorf("segments length mismatch: got %d, want %d", len(key.Segments), len(tc.ExpectedKey.Segments))
				return
			}

			for i, seg := range key.Segments {
				if seg != tc.ExpectedKey.Segments[i] {
					t.Errorf("segment %d mismatch: got %q, want %q", i, seg, tc.ExpectedKey.Segments[i])
				}
			}

			if len(tc.ExpectedKey.QuotedSegments) > 0 {
				if len(key.QuotedSegments) != len(tc.ExpectedKey.QuotedSegments) {
					t.Errorf("quoted_segments length mismatch: got %d, want %d", len(key.QuotedSegments), len(tc.ExpectedKey.QuotedSegments))
				} else {
					for i, q := range key.QuotedSegments {
						if q != tc.ExpectedKey.QuotedSegments[i] {
							t.Errorf("quoted_segment %d mismatch: got %v, want %v", i, q, tc.ExpectedKey.QuotedSegments[i])
						}
					}
				}
			}

			if key.IsSegmented() != tc.ExpectedKey.IsSegmented {
				t.Errorf("IsSegmented mismatch: got %v, want %v", key.IsSegmented(), tc.ExpectedKey.IsSegmented)
			}

			if key.Raw != tc.ExpectedKey.Raw {
				t.Errorf("Raw mismatch: got %q, want %q", key.Raw, tc.ExpectedKey.Raw)
			}
		})
	}
}

// The key parser reads the input as bytes. Each byte of a multi-byte UTF-8
// character must be kept as it is, in segments and in transformer arguments.
func TestParseKeyKeepsNonASCIICharacters(t *testing.T) {
	key, err := ParseKey(`msg."é 日本語 😀".ключ|split("é😀")|split(é)`, 0)
	if err != nil {
		t.Fatalf("ParseKey failed: %v", err)
	}
	wantSegments := []string{"msg", "é 日本語 😀", "ключ"}
	if len(key.Segments) != len(wantSegments) {
		t.Fatalf("segments = %q, want %q", key.Segments, wantSegments)
	}
	for i, want := range wantSegments {
		if key.Segments[i] != want {
			t.Errorf("segment %d = %q, want %q", i, key.Segments[i], want)
		}
	}
	if len(key.Transformers) != 2 {
		t.Fatalf("transformers = %+v, want 2", key.Transformers)
	}
	if args := key.Transformers[0].Arguments; len(args) != 1 || args[0] != "é😀" {
		t.Errorf("quoted transformer argument = %q, want [é😀]", args)
	}
	if args := key.Transformers[1].Arguments; len(args) != 1 || args[0] != "é" {
		t.Errorf("unquoted transformer argument = %q, want [é]", args)
	}

	escaped, err := ParseKey(`msg.a\éb`, 0)
	if err != nil {
		t.Fatalf("ParseKey failed: %v", err)
	}
	if len(escaped.Segments) != 2 || escaped.Segments[1] != "aéb" {
		t.Errorf("escaped segments = %q, want [msg, aéb]", escaped.Segments)
	}
}

func TestParseKeepsNonASCIIKeySegment(t *testing.T) {
	result, err := Parse(`msg."é"|split("é")='v'`)
	if err != nil {
		t.Fatalf("Parse failed: %v", err)
	}
	expr := firstExpression(result.Root)
	if expr == nil {
		t.Fatal("no expression in the parsed tree")
	}
	if len(expr.Key.Segments) != 2 || expr.Key.Segments[1] != "é" {
		t.Errorf("segments = %q, want [msg, é]", expr.Key.Segments)
	}
	if args := expr.Key.Transformers[0].Arguments; len(args) != 1 || args[0] != "é" {
		t.Errorf("transformer argument = %q, want [é]", args)
	}
}

// All ranges of a key are code point offsets. A key with non-ASCII characters
// must have the same ranges as a key of the same shape where each of those
// characters is replaced by one ASCII character.
func TestParseKeyRangesAreCodePointOffsets(t *testing.T) {
	pairs := []struct {
		name     string
		nonASCII string
		ascii    string
	}{
		{"segments", `ключ.значение.x`, `kluc.znacenie.x`},
		{"quoted segment", `msg."é 日".ключ`, `msg."e j".kluc`},
		{"quoted segment first", `'имя'.поле`, `'nam'.pole`},
		{"escaped character", `msg.a\éb.c`, `msg.a\eb.c`},
		{"trailing dot", `ключ.`, `kluc.`},
		{"transformers", `ключ|upper|split("é😀", ж)|len`, `kluc|upper|split("eX", z)|len`},
		{"transformer without close", `ключ|split("é"`, `kluc|split("e"`},
		{"non-ASCII transformer name", `msg|преобразовать(1)|len`, `msg|preobrazovatx(1)|len`},
	}

	for _, pair := range pairs {
		t.Run(pair.name, func(t *testing.T) {
			const baseOffset = 7
			got, err := ParseKey(pair.nonASCII, baseOffset)
			if err != nil {
				t.Fatalf("ParseKey(%q) failed: %v", pair.nonASCII, err)
			}
			want, err := ParseKey(pair.ascii, baseOffset)
			if err != nil {
				t.Fatalf("ParseKey(%q) failed: %v", pair.ascii, err)
			}

			if got.Range != want.Range {
				t.Errorf("key range = %+v, want %+v", got.Range, want.Range)
			}
			if len(got.SegmentRanges) != len(want.SegmentRanges) {
				t.Fatalf("segment ranges = %+v, want %+v", got.SegmentRanges, want.SegmentRanges)
			}
			for i := range want.SegmentRanges {
				if got.SegmentRanges[i] != want.SegmentRanges[i] {
					t.Errorf("segment %d range = %+v, want %+v", i, got.SegmentRanges[i], want.SegmentRanges[i])
				}
			}
			if len(got.Transformers) != len(want.Transformers) {
				t.Fatalf("transformers = %+v, want %+v", got.Transformers, want.Transformers)
			}
			for i := range want.Transformers {
				g, w := got.Transformers[i], want.Transformers[i]
				if g.Range != w.Range {
					t.Errorf("transformer %d range = %+v, want %+v", i, g.Range, w.Range)
				}
				if g.NameRange != w.NameRange {
					t.Errorf("transformer %d name range = %+v, want %+v", i, g.NameRange, w.NameRange)
				}
				if len(g.ArgumentRanges) != len(w.ArgumentRanges) {
					t.Fatalf("transformer %d argument ranges = %+v, want %+v", i, g.ArgumentRanges, w.ArgumentRanges)
				}
				for j := range w.ArgumentRanges {
					if g.ArgumentRanges[j] != w.ArgumentRanges[j] {
						t.Errorf("transformer %d argument %d range = %+v, want %+v", i, j, g.ArgumentRanges[j], w.ArgumentRanges[j])
					}
				}
			}
		})
	}
}

func TestParseKeyErrorRangeIsCodePointOffset(t *testing.T) {
	_, gotErr := ParseKey(`ключ."é`, 3)
	_, wantErr := ParseKey(`kluc."e`, 3)
	got, ok1 := gotErr.(*KeyParseError)
	want, ok2 := wantErr.(*KeyParseError)
	if !ok1 || !ok2 {
		t.Fatalf("errors = %v and %v, want two *KeyParseError", gotErr, wantErr)
	}
	if got.Range != want.Range {
		t.Errorf("error range = %+v, want %+v", got.Range, want.Range)
	}
}
