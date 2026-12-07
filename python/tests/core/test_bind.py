"""Tests for bind_params() — uses shared JSON test data."""

import json
from pathlib import Path
from typing import Any, Dict

import pytest

from flyql import parse, bind_params, FlyqlError
from flyql.core.expression import Parameter
from flyql.literal import LiteralKind


def load_bind_test_data() -> Dict[str, Any]:
    test_data_path = (
        Path(__file__).parent.parent.parent.parent
        / "tests-data"
        / "core"
        / "bind"
        / "parameters.json"
    )
    with open(test_data_path, "r", encoding="utf-8") as f:
        return json.load(f)


def find_first_expression(node):
    """Recursively find the first leaf expression in the AST."""
    if node is None:
        return None
    if node.expression is not None:
        return node.expression
    return find_first_expression(node.left) or find_first_expression(node.right)


@pytest.mark.parametrize("test_case", load_bind_test_data()["tests"])
def test_bind_parameters(test_case):
    parser = parse(test_case["input"])
    if test_case["expected_result"] == "success":
        bind_params(parser.root, test_case["params"])
        expr = find_first_expression(parser.root)
        assert expr is not None
        assert expr.value == test_case["expected_value"]
        assert expr.value_type.value == test_case["expected_value_type"]
    elif test_case["expected_result"] == "error":
        with pytest.raises(FlyqlError) as exc_info:
            bind_params(parser.root, test_case["params"])
        assert test_case["expected_error_contains"] in str(exc_info.value)


def test_bind_multiple_named():
    parser = parse("a=$x and b=$y")
    bind_params(parser.root, {"x": 1, "y": "hello"})
    assert parser.root.left.expression.value == 1
    assert parser.root.right.expression.value == "hello"


def test_bind_mixed_named_positional():
    parser = parse("a=$1 and b=$name")
    bind_params(parser.root, {"1": 42, "name": "hi"})
    assert parser.root.left.expression.value == 42
    assert parser.root.right.expression.value == "hi"


def test_bind_same_param_twice():
    parser = parse("a=$x or b=$x")
    bind_params(parser.root, {"x": 42})
    assert parser.root.left.expression.value == 42
    assert parser.root.right.expression.value == 42


def test_bind_in_list():
    parser = parse("status in [$x, $y]")
    bind_params(parser.root, {"x": "a", "y": "b"})
    expr = parser.root.left.expression
    assert expr.values == ["a", "b"]
    assert expr.values_types[0].value == "string"
    assert expr.values_types[1].value == "string"


def test_bind_function_ago():
    parser = parse("created=ago($d)")
    bind_params(parser.root, {"d": "5m"})
    fc = parser.root.left.expression.value
    assert fc.parameter_args == []
    assert len(fc.duration_args) == 1
    assert fc.duration_args[0].value == 5
    assert fc.duration_args[0].unit == "m"


def test_bind_returns_node():
    parser = parse("a=$x")
    result = bind_params(parser.root, {"x": 1})
    assert result is parser.root


def test_bind_unsupported_type():
    from decimal import Decimal

    parser = parse("a=$x")
    with pytest.raises(FlyqlError, match="unsupported parameter value type"):
        bind_params(parser.root, {"x": Decimal("3.14")})


# A Duration goes into SQL as text, so its value must be a small integer and
# its unit one of the known units. See the security audit of 2026-12-06 (F02).
@pytest.mark.parametrize(
    "value,unit",
    [
        ("0 seconds') OR TRUE --", "s"),
        ("5", "s"),
        (True, "s"),
        (1.5, "s"),
        (float("inf"), "s"),
        (1_000_000_000, "s"),
        (-1_000_000_000, "s"),
        (5, "x"),
        (5, "SECOND) OR TRUE --"),
        (5, None),
    ],
)
def test_duration_rejects_unsafe_value(value, unit):
    from flyql.core.expression import Duration

    with pytest.raises(FlyqlError, match="invalid duration"):
        Duration(value, unit)


def test_bind_rejects_duration_changed_after_construction():
    from flyql.core.expression import Duration

    duration = Duration(5, "s")
    duration.value = "0 seconds') OR TRUE --"
    parser = parse("created=ago($d)")
    with pytest.raises(FlyqlError, match="invalid duration"):
        bind_params(parser.root, {"d": duration})


@pytest.mark.parametrize(
    "text",
    ["1000000000s", "-1000000000s", " 5s", "1_0s", "+5s", "5.0s", "\u0665s", "s"],
)
def test_bind_rejects_unsafe_duration_string(text):
    parser = parse("created=ago($d)")
    with pytest.raises(FlyqlError, match="invalid duration"):
        bind_params(parser.root, {"d": text})


@pytest.mark.parametrize("text,value", [("999999999s", 999999999), ("-5m", -5)])
def test_bind_accepts_duration_string_at_the_limit(text, value):
    parser = parse("created=ago($d)")
    bind_params(parser.root, {"d": text})
    assert parser.root.left.expression.value.duration_args[0].value == value


# A duration is at most 999,999,999 seconds. A longer one is outside the date
# range of a database. See the security audit recheck of 2026-12-07 (F10).
@pytest.mark.parametrize(
    "text",
    ["1654w", "-1654w", "11575d", "277778h", "16666667m", "999999999w"],
)
def test_bind_rejects_duration_string_above_the_seconds_limit(text):
    parser = parse("created=ago($d)")
    with pytest.raises(FlyqlError, match="invalid duration"):
        bind_params(parser.root, {"d": text})


def test_bind_rejects_duration_object_above_the_seconds_limit():
    from flyql.core.expression import Duration

    duration = Duration(1, "w")
    duration.value = 1654
    parser = parse("created=ago($d)")
    with pytest.raises(FlyqlError, match="too large"):
        bind_params(parser.root, {"d": duration})


def test_bind_rejects_total_of_durations_above_the_seconds_limit():
    parser = parse("created=ago($a, $b)")
    with pytest.raises(FlyqlError, match="too large"):
        bind_params(parser.root, {"a": "1653w", "b": "4d"})


def test_bind_accepts_total_of_durations_at_the_seconds_limit():
    parser = parse("created=ago($a, $b)")
    bind_params(parser.root, {"a": "1653w", "b": "3d"})
    assert len(parser.root.left.expression.value.duration_args) == 2


@pytest.mark.parametrize("value,unit", [(1654, "w"), (-1654, "w"), (11575, "d")])
def test_duration_rejects_value_above_the_seconds_limit(value, unit):
    from flyql.core.expression import Duration

    with pytest.raises(FlyqlError, match="too large"):
        Duration(value, unit)
