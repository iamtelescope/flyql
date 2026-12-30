package main

import (
	"fmt"
	flyql "github.com/iamtelescope/flyql/golang/v3"
	"github.com/iamtelescope/flyql/golang/v3/generators/clickhouse"
)

func main() {
	// Parse a query with parameter placeholders
	result, err := flyql.Parse(`status = $code and env in [$env, 'staging']`)
	if err != nil {
		panic(err)
	}

	// List the parameters of the query
	for _, ref := range flyql.Parameters(result.Root) {
		fmt.Println(ref.Name, ref.Location)
	}

	// Bind concrete values to the parameters
	if err := flyql.BindParams(result.Root, map[string]any{
		"code": 200,
		"env":  "prod",
	}); err != nil {
		panic(err)
	}

	// Generate SQL
	columns := map[string]*clickhouse.Column{
		"status": clickhouse.NewColumn(clickhouse.ColumnDef{Name: "status", Type: "Int32"}),
		"env":    clickhouse.NewColumn(clickhouse.ColumnDef{Name: "env", Type: "String"}),
		"host":   clickhouse.NewColumn(clickhouse.ColumnDef{Name: "host", Type: "String"}),
	}

	sql, err := clickhouse.ToSQLWhere(result.Root, columns)
	if err != nil {
		panic(err)
	}
	fmt.Println(sql)

	// A whole list, a template in a string, and a parameter that has no value
	result, err = flyql.Parse(`status in $codes and host like '${prefix}-%' and env = $env`)
	if err != nil {
		panic(err)
	}
	if err := flyql.BindParamsWithOptions(result.Root, map[string]any{
		"codes":  []int{500, 502},
		"prefix": "web",
		"env":    flyql.Unset,
	}, flyql.BindOptions{Interpolate: true}); err != nil {
		panic(err)
	}
	sql, err = clickhouse.ToSQLWhere(result.Root, columns)
	if err != nil {
		panic(err)
	}
	fmt.Println(sql)
}
