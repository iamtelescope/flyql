package transformers

import (
	"strings"
	"testing"

	"github.com/iamtelescope/flyql/golang/v2/flyqltype"
)

func TestUpperTransformer(t *testing.T) {
	u := Upper{}

	if u.Name() != "upper" {
		t.Errorf("Name() = %q, want %q", u.Name(), "upper")
	}
	if u.InputType() != flyqltype.String {
		t.Errorf("InputType() = %q, want %q", u.InputType(), flyqltype.String)
	}
	if u.OutputType() != flyqltype.String {
		t.Errorf("OutputType() = %q, want %q", u.OutputType(), flyqltype.String)
	}
	if got := u.Description(); got != "Convert the string to uppercase." {
		t.Errorf("Description() = %q, want %q", got, "Convert the string to uppercase.")
	}

	// SQL per dialect
	dialects := []struct {
		dialect string
		col     string
		want    string
	}{
		{"clickhouse", "col", "upper(col)"},
		{"postgresql", "col", "UPPER(col)"},
		{"starrocks", "col", "UPPER(col)"},
	}
	for _, d := range dialects {
		got := u.SQL(d.dialect, d.col, nil)
		if got != d.want {
			t.Errorf("SQL(%q, %q) = %q, want %q", d.dialect, d.col, got, d.want)
		}
	}

	// Apply
	if got := u.Apply("hello", nil); got != "HELLO" {
		t.Errorf("Apply(%q) = %q, want %q", "hello", got, "HELLO")
	}
}

func TestLowerTransformer(t *testing.T) {
	l := Lower{}

	if l.Name() != "lower" {
		t.Errorf("Name() = %q, want %q", l.Name(), "lower")
	}
	if l.InputType() != flyqltype.String {
		t.Errorf("InputType() = %q, want %q", l.InputType(), flyqltype.String)
	}
	if l.OutputType() != flyqltype.String {
		t.Errorf("OutputType() = %q, want %q", l.OutputType(), flyqltype.String)
	}
	if got := l.Description(); got != "Convert the string to lowercase." {
		t.Errorf("Description() = %q, want %q", got, "Convert the string to lowercase.")
	}

	dialects := []struct {
		dialect string
		col     string
		want    string
	}{
		{"clickhouse", "col", "lower(col)"},
		{"postgresql", "col", "LOWER(col)"},
		{"starrocks", "col", "LOWER(col)"},
	}
	for _, d := range dialects {
		got := l.SQL(d.dialect, d.col, nil)
		if got != d.want {
			t.Errorf("SQL(%q, %q) = %q, want %q", d.dialect, d.col, got, d.want)
		}
	}

	if got := l.Apply("HELLO", nil); got != "hello" {
		t.Errorf("Apply(%q) = %q, want %q", "HELLO", got, "hello")
	}
}

func TestLenTransformer(t *testing.T) {
	l := Len{}

	if l.Name() != "len" {
		t.Errorf("Name() = %q, want %q", l.Name(), "len")
	}
	if l.InputType() != flyqltype.String {
		t.Errorf("InputType() = %q, want %q", l.InputType(), flyqltype.String)
	}
	if l.OutputType() != flyqltype.Int {
		t.Errorf("OutputType() = %q, want %q", l.OutputType(), flyqltype.Int)
	}
	if got := l.Description(); got != "Return the length of the string." {
		t.Errorf("Description() = %q, want %q", got, "Return the length of the string.")
	}

	dialects := []struct {
		dialect string
		col     string
		want    string
	}{
		{"clickhouse", "col", "length(col)"},
		{"postgresql", "col", "LENGTH(col)"},
		{"starrocks", "col", "LENGTH(col)"},
	}
	for _, d := range dialects {
		got := l.SQL(d.dialect, d.col, nil)
		if got != d.want {
			t.Errorf("SQL(%q, %q) = %q, want %q", d.dialect, d.col, got, d.want)
		}
	}

	if got := l.Apply("hello", nil); got != 5 {
		t.Errorf("Apply(%q) = %v, want %d", "hello", got, 5)
	}
}

func TestSplitTransformerDescription(t *testing.T) {
	s := Split{}
	if got := s.Description(); got != "Split the string into an array by a delimiter." {
		t.Errorf("Description() = %q, want %q", got, "Split the string into an array by a delimiter.")
	}
}

func TestSplitTransformerSQLEscaping(t *testing.T) {
	s := Split{}

	tests := []struct {
		name      string
		delimiter string
		wantSub   string
	}{
		{
			name:      "escapes single quotes",
			delimiter: "'",
			wantSub:   "\\'",
		},
		{
			name:      "escapes backslashes",
			delimiter: "\\",
			wantSub:   "\\\\",
		},
		{
			name:      "escapes backslash before quote",
			delimiter: "\\'",
			wantSub:   "\\\\\\'",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := s.SQL("clickhouse", "col", []any{tt.delimiter})
			if !strings.Contains(got, tt.wantSub) {
				t.Errorf("SQL() = %q, want substring %q", got, tt.wantSub)
			}
		})
	}
}

func TestSplitTransformerSQLDialectLiterals(t *testing.T) {
	s := Split{}

	tests := []struct {
		name      string
		dialect   string
		delimiter string
		want      string
	}{
		{"postgresql plain delimiter", "postgresql", ",", "STRING_TO_ARRAY(col, ',')"},
		// With standard_conforming_strings=on, a backslash is a literal
		// character in a plain '...' literal. Thus \' must be in E'...'.
		{"postgresql quote", "postgresql", "'))) OR TRUE --", "STRING_TO_ARRAY(col, E'\\'))) OR TRUE --')"},
		{"postgresql backslash", "postgresql", "\\", "STRING_TO_ARRAY(col, E'\\\\')"},
		{"starrocks quote", "starrocks", "'", "SPLIT(col, '\\'')"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := s.SQL(tt.dialect, "col", []any{tt.delimiter}); got != tt.want {
				t.Errorf("SQL() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestSQLStringLiteral(t *testing.T) {
	tests := []struct {
		dialect string
		value   any
		want    string
	}{
		{"clickhouse", "a,b", "'a,b'"},
		{"postgresql", "a,b", "'a,b'"},
		{"starrocks", "a,b", "'a,b'"},
		{"clickhouse", "a'b\\", "'a\\'b\\\\'"},
		{"starrocks", "a'b\\", "'a\\'b\\\\'"},
		{"postgresql", "a'b\\", "E'a\\'b\\\\'"},
		{"postgresql", "a\nb", "E'a\\nb'"},
		{"clickhouse", "a\nb", "'a\\nb'"},
		{"postgresql", 5, "'5'"},
	}
	for _, tt := range tests {
		if got := SQLStringLiteral(tt.dialect, tt.value); got != tt.want {
			t.Errorf("SQLStringLiteral(%q, %#v) = %q, want %q", tt.dialect, tt.value, got, tt.want)
		}
	}
}

func TestBuiltinsImplementTransformerInterface(t *testing.T) {
	// Verify all builtins satisfy the Transformer interface at compile time
	var _ Transformer = Upper{}
	var _ Transformer = Lower{}
	var _ Transformer = Len{}
	var _ Transformer = Split{}
}
