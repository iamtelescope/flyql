"""The generators must reject an AST whose operator is not a FlyQL operator.

The text parser does not make such an AST. This is a guard for a host that
changes the AST after the parse, or that gets the AST from an external source.
"""

import pytest

from flyql.core.exceptions import FlyqlError
from flyql.core.parser import parse
from flyql.generators.clickhouse.column import Column as ClickHouseColumn
from flyql.generators.clickhouse.generator import to_sql_where as clickhouse_where
from flyql.generators.postgresql.column import Column as PostgreSQLColumn
from flyql.generators.postgresql.generator import to_sql_where as postgresql_where
from flyql.generators.starrocks.column import Column as StarRocksColumn
from flyql.generators.starrocks.generator import to_sql_where as starrocks_where

INJECTED_OPERATOR = "IS NOT NULL OR TRUE --"

DIALECTS = [
    pytest.param(
        clickhouse_where,
        {
            "ts": ClickHouseColumn("ts", "Date"),
            "message": ClickHouseColumn("message", "String"),
            "json_column": ClickHouseColumn("json_column", "jsonstring"),
        },
        id="clickhouse",
    ),
    pytest.param(
        postgresql_where,
        {
            "ts": PostgreSQLColumn("ts", "date"),
            "message": PostgreSQLColumn("message", "text"),
            "json_column": PostgreSQLColumn("json_column", "jsonb"),
        },
        id="postgresql",
    ),
    pytest.param(
        starrocks_where,
        {
            "ts": StarRocksColumn("ts", "date"),
            "message": StarRocksColumn("message", "String"),
            "json_column": StarRocksColumn("json_column", "jsonstring"),
        },
        id="starrocks",
    ),
]

# One query for each branch that puts the operator text into the SQL.
QUERIES = [
    pytest.param("ts > now()", id="temporal"),
    pytest.param("ts > ago(1h)", id="temporal_duration"),
    pytest.param("message = 'a'", id="simple"),
    pytest.param("message = ts", id="column_reference"),
    pytest.param("json_column.a = 'a'", id="segmented"),
]


def _find_leaf_expression(node):
    if node is None:
        return None
    if node.expression is not None:
        return node.expression
    return _find_leaf_expression(node.left) or _find_leaf_expression(node.right)


@pytest.mark.parametrize("to_sql_where,columns", DIALECTS)
@pytest.mark.parametrize("query", QUERIES)
def test_mutated_operator_is_rejected(to_sql_where, columns, query):
    root = parse(query).root

    # The query is valid before the mutation.
    assert to_sql_where(root, columns)

    expression = _find_leaf_expression(root)
    assert expression is not None
    expression.operator = INJECTED_OPERATOR

    with pytest.raises(FlyqlError, match="invalid operator"):
        to_sql_where(root, columns)
