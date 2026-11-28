package clickhouse

import (
	"github.com/iamtelescope/flyql/golang/v2/flyqltype"
	"strings"
	"testing"
)

func TestNewColumnDisplayName(t *testing.T) {
	tests := []struct {
		name string
		def  ColumnDef
		want string
	}{
		{
			name: "empty display name by default",
			def:  ColumnDef{Name: "message", Type: "String"},
			want: "",
		},
		{
			name: "with display name",
			def:  ColumnDef{Name: "message", Type: "String", DisplayName: "Message"},
			want: "Message",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			col := NewColumn(tt.def)
			if col.DisplayName != tt.want {
				t.Errorf("DisplayName = %q, want %q", col.DisplayName, tt.want)
			}
		})
	}
}

func TestNormalizeClickHouseTypeWrapperWithSpaces(t *testing.T) {
	// Regression: wrapper regex with ambiguous \s*(.+)\s*\) caused ReDoS
	spaces := strings.Repeat(" ", 10000)
	input := "Nullable(" + spaces + "String" + spaces + ")"
	result := NormalizeClickHouseType(input)
	if result != flyqltype.String {
		t.Errorf("NormalizeClickHouseType(%q...) = %q, want %q", input[:30], result, flyqltype.String)
	}
}

func TestNormalizeClickHouseTypeNestedWrapper(t *testing.T) {
	result := NormalizeClickHouseType("Nullable(DateTime64(3))")
	if result != flyqltype.Date {
		t.Errorf("NormalizeClickHouseType(Nullable(DateTime64(3))) = %q, want %q", result, flyqltype.Date)
	}
}

// ClickHouse accepts a bare identifier only if it is ASCII letters, ASCII
// digits and "_", and it does not start with a digit.
func TestEscapeIdentifier(t *testing.T) {
	tests := []struct {
		name string
		want string
	}{
		{"message", "message"},
		{"_private1", "_private1"},
		{"1st", "`1st`"},
		{"user-id", "`user-id`"},
		{"имя", "`имя`"},
		{"名前", "`名前`"},
		{"café", "`café`"},
		{"a`b", "`a``b`"},
		{"", ""},
	}
	for _, tt := range tests {
		if got := escapeIdentifier(tt.name); got != tt.want {
			t.Errorf("escapeIdentifier(%q) = %q, want %q", tt.name, got, tt.want)
		}
	}
}
