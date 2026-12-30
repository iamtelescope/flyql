from flyql import Unset, bind_params, parameters, parse
from flyql.generators.clickhouse.column import Column
from flyql.generators.clickhouse.generator import to_sql_where

columns = {
    "status": Column("status", "Int32"),
    "env": Column("env", "String"),
    "host": Column("host", "String"),
}

# Parse a query with parameter placeholders
result = parse("status = $code and env in [$env, 'staging']")

# List the parameters of the query
print([ref.name for ref in parameters(result.root)])

# Bind concrete values to the parameters
bind_params(result.root, {"code": 200, "env": "prod"})

# Generate SQL
print(to_sql_where(result.root, columns))

# A whole list, a template in a string, and a parameter that has no value
result = parse("status in $codes and host like '${prefix}-%' and env = $env")
bind_params(
    result.root,
    {"codes": [500, 502], "prefix": "web", "env": Unset},
    interpolate=True,
)
print(to_sql_where(result.root, columns))
