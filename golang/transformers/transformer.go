package transformers

import (
	"fmt"
	"strings"

	"github.com/iamtelescope/flyql/golang/v2/flyqltype"
)

var sqlEscapeCharsMap = map[rune]string{
	'\b':   "\\b",
	'\f':   "\\f",
	'\r':   "\\r",
	'\n':   "\\n",
	'\t':   "\\t",
	'\x00': "\\0",
	'\a':   "\\a",
	'\v':   "\\v",
	'\\':   "\\\\",
	'\'':   "\\'",
}

// Characters that go into the literal as is for a dialect. PostgreSQL has no
// \a or \v escape, and an escape that StarRocks does not know would lose its
// backslash, so the value would change.
var sqlRawChars = map[string]string{
	"postgresql": "\a\v",
	"starrocks":  "\a\v\f",
}

// SQLStringLiteral encodes value as a SQL string literal for dialect.
//
// Transformer arguments come from the query text, thus they are untrusted
// input. Each Transformer.SQL implementation must use this function (or an
// equivalent dialect-aware encoder) before it puts an argument into the SQL
// text.
//
// ClickHouse and StarRocks read backslash escapes in a plain '...' literal.
// PostgreSQL reads them only in an escape-string literal (E'...'), so that
// prefix is added when the value needs an escape.
func SQLStringLiteral(dialect string, value any) string {
	text, ok := value.(string)
	if !ok {
		text = fmt.Sprintf("%v", value)
	}
	needsEscape := false
	var body strings.Builder
	rawChars := sqlRawChars[dialect]
	for _, c := range text {
		if escaped, found := sqlEscapeCharsMap[c]; found && !strings.ContainsRune(rawChars, c) {
			body.WriteString(escaped)
			needsEscape = true
		} else {
			body.WriteRune(c)
		}
	}
	if dialect == "postgresql" && needsEscape {
		return "E'" + body.String() + "'"
	}
	return "'" + body.String() + "'"
}

// ArgSpec describes a single argument in a transformer's schema.
type ArgSpec struct {
	Type     flyqltype.Type
	Required bool
}

// Transformer defines the interface for column value transformers.
// InputType and OutputType report the flyql semantic type the transformer
// accepts and produces respectively. They participate in chain typing
// during validation.
//
// Description returns a human-readable one-line description of the
// transformer. Implementations may return an empty string when no
// description is available.
type Transformer interface {
	Name() string
	Description() string
	InputType() flyqltype.Type
	OutputType() flyqltype.Type
	ArgSchema() []ArgSpec
	SQL(dialect, columnRef string, args []any) string
	Apply(value interface{}, args []any) interface{}
}
