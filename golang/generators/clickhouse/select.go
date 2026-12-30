package clickhouse

import (
	"fmt"
	"github.com/iamtelescope/flyql/golang/v3/flyqltype"
	"strings"
	"unicode/utf8"

	flyql "github.com/iamtelescope/flyql/golang/v3"
	"github.com/iamtelescope/flyql/golang/v3/columns"
	"github.com/iamtelescope/flyql/golang/v3/generators/common"
	"github.com/iamtelescope/flyql/golang/v3/transformers"
)

type SelectColumn struct {
	Key     flyql.Key
	Alias   string
	Column  *Column
	SQLExpr string
}

type SelectResult struct {
	Columns []*SelectColumn
	SQL     string
}

// toKeyTransformers converts columns-package transformers (the canonical
// parser's output shape) to flyql-package transformers (the Key's field
// type). Ranges are zero-valued; downstream consumers read only Name
// and Arguments. Arguments are copied (not aliased) so downstream
// mutation cannot leak back into the source ParsedColumn.
func toKeyTransformers(cts []columns.Transformer) []flyql.Transformer {
	result := make([]flyql.Transformer, len(cts))
	for i, ct := range cts {
		args := make([]any, len(ct.Arguments))
		copy(args, ct.Arguments)
		result[i] = flyql.Transformer{
			Name:      ct.Name,
			Arguments: args,
		}
	}
	return result
}

func resolveColumn(key flyql.Key, columns map[string]*Column) (*Column, []string, error) {
	segments := key.Segments
	for i := common.LongestPrefix(segments, columns); i > 0; i-- {
		candidateKey := strings.Join(segments[:i], ".")
		col, ok := columns[candidateKey]
		if !ok {
			continue
		}
		if col != nil && len(col.Children) > 0 {
			// A column with children has no SQL of its own. The segments
			// after it must name a child, and the longest match found none.
			if i == len(segments) {
				return nil, nil, errColumnHasChildren(candidateKey, col)
			}
			return nil, nil, fmt.Errorf("unknown column: %s", strings.Join(segments[:i+1], nestedPathSeparator))
		}
		return col, segments[i:], nil
	}
	return nil, nil, fmt.Errorf("unknown column: %s", key.Raw)
}

func buildSelectExpr(column *Column, path []string) (string, error) {
	if len(path) == 0 {
		return getIdentifier(column), nil
	}

	if column.FlyQLType() == flyqltype.JSON {
		for _, part := range path {
			if err := validateJSONPathPart(part); err != nil {
				return "", err
			}
		}
		pathParts := make([]string, len(path))
		for i, part := range path {
			pathParts[i] = fmt.Sprintf("`%s`", part)
		}
		return fmt.Sprintf("%s.%s", getIdentifier(column), strings.Join(pathParts, ".")), nil
	}

	if column.FlyQLType() == flyqltype.JSONString {
		pathParts := make([]string, len(path))
		for i, part := range path {
			escaped, err := EscapeParam(part)
			if err != nil {
				return "", err
			}
			pathParts[i] = escaped
		}
		return fmt.Sprintf("JSONExtractString(%s, %s)", getIdentifier(column), strings.Join(pathParts, ", ")), nil
	}

	if column.FlyQLType() == flyqltype.Map {
		mapKey := strings.Join(path, ".")
		escaped, err := EscapeParam(mapKey)
		if err != nil {
			return "", err
		}
		return fmt.Sprintf("%s[%s]", getIdentifier(column), escaped), nil
	}

	if column.FlyQLType() == flyqltype.Array {
		indexStr := strings.Join(path, ".")
		index, err := common.ParseArrayIndex(indexStr)
		if err != nil {
			return "", fmt.Errorf("invalid array index, expected number: %s", indexStr)
		}
		sqlIndex := index + 1
		return fmt.Sprintf("%s[%d]", getIdentifier(column), sqlIndex), nil
	}

	return "", fmt.Errorf("path access on non-composite column type: %s", column.Name)
}

func ToSQLSelect(text string, cols map[string]*Column, registry ...*transformers.TransformerRegistry) (*SelectResult, error) {
	return ToSQLSelectWithOptions(text, cols, nil, registry...)
}

func ToSQLSelectWithOptions(text string, cols map[string]*Column, options *GeneratorOptions, registry ...*transformers.TransformerRegistry) (*SelectResult, error) {
	opts := options
	if opts == nil {
		opts = NewGeneratorOptions()
	}

	cols = expandColumns(cols)

	parsedCols, err := columns.Parse(text, columns.Capabilities{Transformers: true, Renderers: true})
	if err != nil {
		return nil, err
	}

	result := &SelectResult{
		Columns: make([]*SelectColumn, 0, len(parsedCols)),
	}
	exprs := make([]string, 0, len(parsedCols))
	budget := common.NewTransformerBudget("clickhouse")

	for _, parsed := range parsedCols {
		key, err := flyql.ParseKey(parsed.Name, 0)
		if err != nil {
			return nil, fmt.Errorf("invalid column name %q: %w", parsed.Name, err)
		}
		key.Transformers = toKeyTransformers(parsed.Transformers)

		col, path, err := resolveColumn(key, cols)
		if err != nil {
			return nil, err
		}

		sqlExpr, err := buildSelectExpr(col, path)
		if err != nil {
			return nil, fmt.Errorf("column %q: %w", parsed.Name, err)
		}

		if len(key.Transformers) > 0 {
			var reg *transformers.TransformerRegistry
			if len(registry) > 0 && registry[0] != nil {
				reg = registry[0]
			} else {
				reg = transformers.DefaultRegistry()
			}
			if err := validateTransformerChain(key.Transformers, reg); err != nil {
				return nil, fmt.Errorf("column %q: %w", parsed.Name, err)
			}
			if err := budget.Add(utf8.RuneCountInString(sqlExpr), key.Transformers, reg); err != nil {
				return nil, fmt.Errorf("column %q: %w", parsed.Name, err)
			}
			sqlExpr, err = applyTransformerSQL(sqlExpr, key.Transformers, "clickhouse", reg)
			if err != nil {
				return nil, fmt.Errorf("column %q: %w", parsed.Name, err)
			}
		}

		alias := ""
		if parsed.Alias != nil {
			alias = *parsed.Alias
		}
		if alias != "" {
			sqlExpr = fmt.Sprintf("%s AS %s", sqlExpr, quoteAlias(alias))
		} else if len(path) > 0 {
			// The name has no transformer part, so a "|" here is in a
			// quoted segment and belongs to the name.
			alias = key.Raw
			sqlExpr = fmt.Sprintf("%s AS %s", sqlExpr, quoteAlias(alias))
		}

		result.Columns = append(result.Columns, &SelectColumn{
			Key:     key,
			Alias:   alias,
			Column:  col,
			SQLExpr: sqlExpr,
		})
		exprs = append(exprs, sqlExpr)
	}

	if opts.Format && len(exprs) > 0 {
		indent := opts.indentUnit()
		var sb strings.Builder
		sb.WriteString(exprs[0])
		for _, e := range exprs[1:] {
			sb.WriteString(",\n")
			sb.WriteString(indent)
			sb.WriteString(e)
		}
		result.SQL = sb.String()
	} else {
		result.SQL = strings.Join(exprs, ", ")
	}
	return result, nil
}
