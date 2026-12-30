import copy
import pickle

import pytest

from flyql import (
    Column,
    ColumnRef,
    ColumnSchema,
    FlyqlError,
    Modifier,
    Type,
    Unset,
    bind_params,
    default_modifier_registry,
    diagnose,
    parse,
)
from flyql.generators.clickhouse import generator as clickhouse
from flyql.generators.postgresql import generator as postgresql
from flyql.generators.starrocks import generator as starrocks
from flyql.matcher import Evaluator, Record

from .helpers import bind_case, first_expression, load_cases

DIALECTS = [
    (clickhouse, "String", "Int64", "{0}", "1"),
    (postgresql, "text", "bigint", '"{0}"', "TRUE"),
    (starrocks, "STRING", "BIGINT", "`{0}`", "TRUE"),
]


@pytest.mark.parametrize("case", load_cases("column_ref") + load_cases("unset"))
def test_markers(case):
    expr = bind_case(case, interpolate=case.get("interpolate", False))
    if expr is None:
        return
    if "expected_values" in case:
        assert expr.values == case["expected_values"]
        assert expr.values_types == case["expected_values_types"]
        return
    assert expr.value == case["expected_value"]
    assert expr.value_type == case["expected_value_type"]
    assert expr.values is None
    assert expr.values_types is None


def _shape(node):
    """The parts of a tree that must be the same."""
    if node is None:
        return None
    expr = node.expression
    if expr is not None:
        return (
            node.negated,
            expr.key.raw,
            expr.operator,
            expr.value,
            expr.value_type,
            expr.values,
        )
    return (
        node.negated,
        node.bool_operator,
        _shape(node.left),
        _shape(node.right),
    )


@pytest.mark.parametrize("case", load_cases("unset_tree"))
def test_unset_removes_the_condition(case):
    root = _bound(case["input"], Unset)
    if case["expected_query"] is not None:
        assert _shape(root) == _shape(parse(case["expected_query"]).root)
        return
    assert (root.negated, root.bool_operator, root.right) == (False, "and", None)
    assert root.left.negated is False
    assert root.left.expression.value is True
    assert root.left.expression.value_type == "constant"


def test_unset_in_a_tree_that_is_one_leaf():
    leaf = parse("not a = $x").root.left
    assert bind_params(leaf, {"x": Unset}) is leaf
    assert leaf.negated is False
    assert leaf.expression.value is True


def test_unset_is_one_object():
    assert repr(Unset) == "Unset"
    assert Unset is not None
    assert type(Unset)() is Unset
    assert copy.deepcopy(Unset) is Unset
    assert pickle.loads(pickle.dumps(Unset)) is Unset


def _bound(text, value):
    return bind_params(parse(text).root, {"x": value})


@pytest.mark.parametrize("module,text,integer,quote,true", DIALECTS)
def test_sql(module, text, integer, quote, true):
    columns = {
        "a": module.Column("a", text),
        "c": module.Column("c", text),
        "b": module.Column("b", integer),
    }

    def where(query, value):
        return module.to_sql_where(_bound(query, value), columns)

    b = quote.format("b")
    assert where("a = $x and b = 1", Unset) == f"{b} = 1"
    assert where("a != $x", Unset) == true
    assert where("not a = $x", Unset) == true
    assert where("b = 1 and (a in $x or b = 2 or b = 3)", Unset) == (
        f"{b} = 1 AND ({b} = 2 OR {b} = 3)"
    )
    # The database does not read the key, so it can be unknown.
    assert where("zzz = $x", Unset) == true
    assert where("a = $x", ColumnRef("c")) == module.to_sql_where(
        parse("a = c").root, columns
    )
    assert where("a in [$x, 'v']", ColumnRef("c")) == module.to_sql_where(
        parse("a in [c, 'v']").root, columns
    )
    with pytest.raises(FlyqlError, match="unknown column: zzz"):
        where("a = $x", ColumnRef("zzz"))
    # A list of columns is correct for a column of any type.
    assert where("b in $x", [ColumnRef("b")]) == f"{b} IN ({b})"
    # Only a parameter can give a pattern that is one backslash.
    pattern = ("E" if module is postgresql else "") + "'" + 4 * chr(92) + "'"
    assert where("a like $x", chr(92)) == f"{quote.format('a')} LIKE {pattern}"


@pytest.mark.parametrize(
    "query,b,expected",
    [
        ("a = $x and b = 1", 1, True),
        ("a = $x and b = 1", 2, False),
        ("a != $x", 1, True),
        ("a != $x or b = 1", 1, True),
        ("a != $x or b = 1", 2, False),
    ],
)
def test_matcher_unset(query, b, expected):
    root = _bound(query, Unset)
    assert Evaluator().evaluate(root, Record({"a": "v", "b": b})) is expected


def test_matcher_column_ref():
    root = _bound("a = $x", ColumnRef("c"))
    assert Evaluator().evaluate(root, Record({"a": "v", "c": "v"}))
    assert not Evaluator().evaluate(root, Record({"a": "v", "c": "w"}))


SCHEMA = ColumnSchema(
    {
        "a": Column("a", Type.String),
        "c": Column("c", Type.String),
        "j": Column("j", Type.JSON),
        "t": Column("t", Type.Array),
        "p.q": Column("p.q", Type.String),
    }
)


@pytest.mark.parametrize(
    "query,name",
    [
        ("a = zzz", "zzz"),
        ("a in ['v', zzz]", "zzz"),
        ("a = c.d", "c.d"),
        ("a = c|upper", "c|upper"),
    ],
)
def test_matcher_unknown_column(query, name):
    root = parse(query).root
    record = Record({"a": "v", name: "v"})
    with pytest.raises(FlyqlError) as exc_info:
        Evaluator(columns=SCHEMA).evaluate(root, record)
    assert str(exc_info.value) == f"unknown column: {name}"


def test_matcher_known_names():
    schema = Evaluator(columns=SCHEMA)
    assert schema.evaluate(parse("a = c").root, Record({"a": "v", "c": "v"}))
    assert schema.evaluate(parse("a = j.k").root, Record({"a": "v", "j": {"k": "v"}}))
    assert schema.evaluate(parse("a").root, Record({"a": "v"}))
    assert schema.evaluate(parse("a = t.0").root, Record({"a": "v", "t": ["v"]}))
    assert schema.evaluate(parse("a in [t.0]").root, Record({"a": "v", "t": ["v"]}))
    assert schema.evaluate(parse("a = p.q").root, Record({"a": "v", "p": {"q": "v"}}))
    # With a schema, a field that the record does not have is null.
    for query in ("a = c", "a in [c]", "a like c", "a ~ c", "a has c", "a != c"):
        assert not schema.evaluate(parse(query).root, Record({"a": "c"})), query
    # With no schema, a name that the record does not have is a string.
    assert Evaluator().evaluate(parse("a = zzz").root, Record({"a": "zzz"}))


def test_diagnose_skips_a_constant():
    root = parse("zzz = $x").root
    assert diagnose(root, SCHEMA) != []
    bind_params(root, {"x": Unset})
    assert diagnose(root, SCHEMA) == []


def test_str():
    assert str(first_expression(_bound("a = $x", Unset))) == "true"
    assert str(first_expression(_bound("a not in $x", Unset))) == "true"


def test_unset_after_a_failed_bind():
    root = parse("a = $x or b = $y").root
    with pytest.raises(FlyqlError, match="unbound parameter"):
        bind_params(root, {"x": Unset})
    bind_params(root, {"x": Unset, "y": 1})
    assert _shape(root) == _shape(parse("b = 1").root)


def test_unset_in_a_shared_group():
    group = parse("a = 1 and not (b = $x and c = 1)").root.right
    root = parse("a = 1 or b = 1").root
    root.left = root.right = group
    bind_params(root, {"x": Unset})
    assert _shape(root) == _shape(parse("not c = 1 or not c = 1").root)
    assert Evaluator().evaluate(group, Record({"c": 1})) is False


@pytest.mark.parametrize("marker", [Unset, ColumnRef("b")])
def test_marker_in_a_list_for_a_modifier(marker):
    modifiers = default_modifier_registry()
    modifiers.register(Modifier("csv", False, lambda v: ",".join(map(str, v))))
    root = parse("a = '${x:csv}'").root
    with pytest.raises(FlyqlError, match="is not allowed here: [$]x"):
        bind_params(root, {"x": [1, marker]}, interpolate=True, modifiers=modifiers)
