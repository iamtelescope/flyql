package clickhouse

import (
	"strings"
	"testing"

	flyql "github.com/iamtelescope/flyql/golang/v2"
)

func findLeafExpression(node *flyql.Node) *flyql.Expression {
	if node == nil {
		return nil
	}
	if node.Expression != nil {
		return node.Expression
	}
	if expr := findLeafExpression(node.Left); expr != nil {
		return expr
	}
	return findLeafExpression(node.Right)
}

// The generator must reject an AST whose operator is not a FlyQL operator.
// The text parser does not make such an AST. This is a guard for a host that
// changes the AST after the parse, or that gets the AST from an external
// source.
func TestMutatedOperatorIsRejected(t *testing.T) {
	cols := loadColumns(t)

	// One query for each branch that puts the operator text into the SQL.
	queries := map[string]string{
		"temporal":          "created_at > now()",
		"temporal_duration": "created_at > ago(1h)",
		"simple":            "message = 'a'",
		"column_reference":  "message = name",
		"segmented":         "json_column.a = 'a'",
	}

	for name, query := range queries {
		t.Run(name, func(t *testing.T) {
			res, err := flyql.Parse(query)
			if err != nil {
				t.Fatalf("parse failed: %v", err)
			}
			// The query is valid before the mutation.
			if _, err := ToSQLWhere(res.Root, cols); err != nil {
				t.Fatalf("generation failed before the mutation: %v", err)
			}

			expr := findLeafExpression(res.Root)
			if expr == nil {
				t.Fatal("no leaf expression")
			}
			expr.Operator = "IS NOT NULL OR TRUE --"

			sql, err := ToSQLWhere(res.Root, cols)
			if err == nil {
				t.Fatalf("expected an error, got SQL: %s", sql)
			}
			if !strings.Contains(err.Error(), "operator") {
				t.Fatalf("expected an operator error, got: %v", err)
			}
		})
	}
}
