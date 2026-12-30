package common

import (
	"fmt"
	"strings"
	"unicode/utf8"

	flyql "github.com/iamtelescope/flyql/golang/v3"
	"github.com/iamtelescope/flyql/golang/v3/flyqltype"
	"github.com/iamtelescope/flyql/golang/v3/transformers"
)

// A cast writes its input more than one time, so a chain of casts multiplies
// the SQL. The first limit is for one chain, the second one for the full
// statement.
const (
	maxColumnCopies   = 100
	maxTransformerSQL = 1_000_000
)

func argumentCountError(t flyql.Transformer, transformer transformers.Transformer) error {
	schema := transformer.ArgSchema()
	requiredCount := 0
	for _, s := range schema {
		if s.Required {
			requiredCount++
		}
	}
	maxCount := len(schema)
	got := len(t.Arguments)
	if got >= requiredCount && got <= maxCount {
		return nil
	}
	if requiredCount == maxCount {
		return fmt.Errorf("%s expects %d arguments, got %d", t.Name, requiredCount, got)
	}
	return fmt.Errorf("%s expects %d..%d arguments, got %d", t.Name, requiredCount, maxCount, got)
}

// chainSize returns how many times the SQL has the column, and the length of the
// other text. uses is how many times the SQL has the chain. The function does
// not build the SQL: it measures each transformer with two short names. A chain
// that is not correct is measured up to its error, which ApplyTransformerSQL
// returns.
func chainSize(chain []flyql.Transformer, dialect string, registry *transformers.TransformerRegistry, uses int) (copies, text int, err error) {
	copies = 1
	for i, t := range chain {
		transformer := registry.Get(t.Name)
		if transformer == nil || argumentCountError(t, transformer) != nil || RefuseUnboundArguments(chain[i:i+1]) != nil {
			break
		}
		size := utf8.RuneCountInString(transformer.SQL(dialect, "a", t.Arguments))
		growth := max(utf8.RuneCountInString(transformer.SQL(dialect, "aa", t.Arguments))-size, 0)
		copies = max(copies*growth, 1)
		text = text*growth + max(size-growth, 0)
		if copies*uses > maxColumnCopies {
			return 0, 0, fmt.Errorf("too many transformers: the SQL has the column more than %d times", maxColumnCopies)
		}
	}
	return copies * uses, text * uses, nil
}

// TransformerBudget counts the SQL of all transformers of one statement.
type TransformerBudget struct {
	dialect string
	total   int
}

// NewTransformerBudget returns a budget for one statement.
func NewTransformerBudget(dialect string) *TransformerBudget {
	return &TransformerBudget{dialect: dialect}
}

// Add adds a chain before its SQL is built.
func (b *TransformerBudget) Add(columnLength int, chain []flyql.Transformer, registry *transformers.TransformerRegistry) error {
	return b.add(columnLength, chain, registry, 1)
}

func (b *TransformerBudget) add(columnLength int, chain []flyql.Transformer, registry *transformers.TransformerRegistry, uses int) error {
	if len(chain) == 0 {
		return nil
	}
	copies, text, err := chainSize(chain, b.dialect, registry, uses)
	if err != nil {
		return err
	}
	if b.total += copies*columnLength + text; b.total > maxTransformerSQL {
		return fmt.Errorf("transformers make too much SQL: the limit is %d characters", maxTransformerSQL)
	}
	return nil
}

// CheckTransformerSQL returns an error when the transformers of a query make
// too much SQL. info returns the SQL name that the host gives to a column, and
// the type of the column.
func CheckTransformerSQL[C any](root *flyql.Node, columns map[string]C, info func(C) (string, flyqltype.Type), dialect string, registry []*transformers.TransformerRegistry) error {
	reg := transformers.DefaultRegistry()
	if len(registry) > 0 && registry[0] != nil {
		reg = registry[0]
	}
	budget := NewTransformerBudget(dialect)
	var walk func(node *flyql.Node) error
	walk = func(node *flyql.Node) error {
		if node == nil {
			return nil
		}
		if node.Expression != nil && len(node.Expression.Key.Transformers) > 0 {
			key := node.Expression.Key
			uses := 1
			op := node.Expression.Operator
			length, pathType := measureColumn(key.Segments, columns, info)
			jsonNotRegex := dialect == "clickhouse" && pathType == flyqltype.JSON && op == flyql.OpNotRegex
			if op == flyql.OpTruthy || op == flyql.OpNotHas || jsonNotRegex {
				// A null test and a comparison.
				uses = 2
			}
			if dialect == "clickhouse" && pathType == flyqltype.JSONString && TransformerInputType(key.Transformers, reg) == flyqltype.Any {
				// The leaf reads the type, the text and the raw value.
				length = length*3 + 80
			}
			if err := budget.add(length, key.Transformers, reg, uses); err != nil {
				return err
			}
		}
		if err := walk(node.Left); err != nil {
			return err
		}
		return walk(node.Right)
	}
	return walk(root)
}

// measureColumn returns the approximate length of the SQL of a column, and the
// type of the column when the key has a path in it.
func measureColumn[C any](segments []string, columns map[string]C, info func(C) (string, flyqltype.Type)) (length int, pathType flyqltype.Type) {
	for _, segment := range segments {
		// Each segment has quotes and an operator. The SQL escapes some
		// characters.
		length += 8
		for _, char := range segment {
			length++
			if char < ' ' || strings.ContainsRune("'\"`\\", char) {
				length++
			}
		}
	}
	for i := LongestPrefix(segments, columns); i > 0; i-- {
		if column, ok := columns[strings.Join(segments[:i], ".")]; ok {
			raw, columnType := info(column)
			if i < len(segments) {
				pathType = columnType
			}
			return length + utf8.RuneCountInString(raw), pathType
		}
	}
	return length, pathType
}

// ApplyTransformerSQL returns the SQL of a transformer chain for a column.
func ApplyTransformerSQL(columnRef string, chain []flyql.Transformer, dialect string, registry *transformers.TransformerRegistry) (string, error) {
	if err := RefuseUnboundArguments(chain); err != nil {
		return "", err
	}
	if _, _, err := chainSize(chain, dialect, registry, 1); err != nil {
		return "", err
	}
	result := columnRef
	for _, t := range chain {
		transformer := registry.Get(t.Name)
		if transformer == nil {
			return "", fmt.Errorf("unknown transformer: %s", t.Name)
		}
		if err := argumentCountError(t, transformer); err != nil {
			return "", err
		}
		result = transformer.SQL(dialect, result, t.Arguments)
	}
	return result, nil
}
