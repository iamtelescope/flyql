import importlib

import pytest

from flyql import FlyqlError, bind_params, match, parse

from .helpers import bind_case, first_expression, load_cases

DIALECTS = [
    ("clickhouse", "String", "Int64"),
    ("postgresql", "text", "bigint"),
    ("starrocks", "VARCHAR(255)", "BIGINT"),
]


def to_where(dialect, text_type, int_type, root):
    module = importlib.import_module(f"flyql.generators.{dialect}.generator")
    column = importlib.import_module(f"flyql.generators.{dialect}.column").Column
    columns = {"host": column("host", text_type), "code": column("code", int_type)}
    return module.to_sql_where(root, columns)


@pytest.mark.parametrize("case", load_cases("list"))
def test_list(case):
    expr = bind_case(case)
    if expr is None:
        return
    assert expr.values == case["expected_values"]
    assert [t.value for t in expr.values_types or []] == case["expected_values_types"]
    assert expr.value is None
    assert expr.value_type is None


def test_tuple_is_a_list():
    root = parse("host in $hosts").root
    bind_params(root, {"hosts": ("a", "b")})
    assert first_expression(root).values == ["a", "b"]


@pytest.mark.parametrize("dialect,text_type,int_type", DIALECTS)
@pytest.mark.parametrize(
    "query,value,literal",
    [
        ("host in $x", ["a", "b'c"], "host in ['a', \"b'c\"]"),
        ("host not in $x", ["a"], "host not in ['a']"),
        ("code in $x", [1, 2], "code in [1, 2]"),
        ("host in $x", [], "host in []"),
        ("not code in $x", [1], "not code in [1]"),
    ],
)
def test_sql_equals_the_literal_list(
    dialect, text_type, int_type, query, value, literal
):
    root = parse(query).root
    bind_params(root, {"x": value})
    assert to_where(dialect, text_type, int_type, root) == to_where(
        dialect, text_type, int_type, parse(literal).root
    )


@pytest.mark.parametrize("dialect,text_type,int_type", DIALECTS)
def test_generator_refuses_an_unbound_list(dialect, text_type, int_type):
    with pytest.raises(FlyqlError, match=r"unbound parameter '\$x'"):
        to_where(dialect, text_type, int_type, parse("host in $x").root)


def test_matcher():
    with pytest.raises(FlyqlError, match=r"unbound parameter '\$x'"):
        match("host in $x", {"host": "a"})


def test_str():
    assert str(first_expression(parse("host not in $x").root)) == "host not in $x"
