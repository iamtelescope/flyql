import importlib

import pytest

from flyql import FlyqlError, bind_params, match, parse
from flyql.core.parameter import Parameter
from flyql.matcher import Evaluator, Record

from .helpers import bind_case, first_expression, load_cases

DIALECTS = [("clickhouse", "String"), ("postgresql", "text"), ("starrocks", "STRING")]


def to_where(dialect, text_type, root):
    module = importlib.import_module(f"flyql.generators.{dialect}.generator")
    column = importlib.import_module(f"flyql.generators.{dialect}.column").Column
    return module.to_sql_where(root, {"tags": column("tags", text_type)})


@pytest.mark.parametrize("case", load_cases("transformer_args"))
def test_transformer_args(case):
    expr = bind_case(case)
    if expr is not None:
        arguments = expr.key.transformers[0].arguments
        assert arguments == case["expected_arguments"]
        assert [type(a) for a in arguments] == [
            type(a) for a in case["expected_arguments"]
        ]


def test_parsed_form():
    args = first_expression(parse("a|f($x, ${1}, '$y') = 1").root)
    assert args.key.transformers[0].arguments == [
        Parameter("x", False),
        Parameter("1", True),
        "$y",
    ]


@pytest.mark.parametrize("dialect,text_type", DIALECTS)
@pytest.mark.parametrize("separator", [";", "ab", "'", "\\", "') OR 1=1 --"])
def test_sql_equals_the_literal_argument(dialect, text_type, separator):
    root = parse("tags|split($sep) has 'x'").root
    bind_params(root, {"sep": separator})
    escaped = separator.replace("\\", "\\\\")
    literal = parse(f"tags|split(\"{escaped}\") has 'x'").root
    assert to_where(dialect, text_type, root) == to_where(dialect, text_type, literal)


@pytest.mark.parametrize("dialect,text_type", DIALECTS)
@pytest.mark.parametrize(
    "query",
    [
        "tags|split($sep) has 'x'",
        "tags|split($sep)",
        "not tags|split($sep)",
        "not (tags|split($sep) or tags = 1)",
    ],
)
def test_generator_refuses_an_unbound_argument(dialect, text_type, query):
    with pytest.raises(
        FlyqlError, match=r"unbound parameter '\$sep' in transformer argument"
    ):
        to_where(dialect, text_type, parse(query).root)


def test_matcher():
    with pytest.raises(
        FlyqlError, match=r"unbound parameter '\$sep' in transformer argument"
    ):
        match("tags|split($sep) has 'b'", {"tags": "a;b"})
    root = parse("tags|split($sep) has 'b'").root
    bind_params(root, {"sep": ";"})
    assert Evaluator().evaluate(root, Record({"tags": "a;b"}))
    assert not Evaluator().evaluate(root, Record({"tags": "a,b"}))
