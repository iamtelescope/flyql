import re

import pytest

from flyql import (
    FlyqlError,
    Modifier,
    ModifierRegistry,
    bind_params,
    default_modifier_registry,
    match,
    parse,
)
from flyql.matcher import Evaluator, Record
from flyql.template import TemplateError, TemplateReference, scan_template

from .helpers import bind_case, first_expression, load_cases

MODIFIERS = {
    "test_upper": Modifier("test_upper", False, lambda value: value.upper()),
    "test_regex_list": Modifier(
        "test_regex_list",
        True,
        lambda value: "(" + "|".join(re.escape(v) for v in value) + ")",
    ),
    "test_not_a_string": Modifier("test_not_a_string", False, lambda value: 1),
}


@pytest.mark.parametrize("case", load_cases("templates"))
def test_templates(case):
    registry = default_modifier_registry()
    for name in case.get("modifiers", []):
        registry.register(MODIFIERS[name])
    expr = bind_case(
        case,
        interpolate=case["interpolate"],
        allow_unused=case.get("allow_unused", False),
        modifiers=registry,
    )
    if expr is None:
        return
    if "expected_value" in case:
        assert expr.value == case["expected_value"]
    if "expected_values" in case:
        assert expr.values == case["expected_values"]
    if "expected_arguments" in case:
        assert expr.key.transformers[0].arguments == case["expected_arguments"]


def test_scan():
    assert scan_template("") == []
    assert scan_template("a$$b") == ["a$b"]
    assert scan_template("a${b:raw}c$d") == [
        "a",
        TemplateReference("b", "raw", 1, 9),
        "c",
        TemplateError("bare $d in string: write ${d} or $$d"),
    ]


def test_registry():
    registry = default_modifier_registry()
    assert registry.names() == ["raw"]
    with pytest.raises(ValueError, match="already registered"):
        registry.register(Modifier("raw", True, str))
    with pytest.raises(ValueError, match="invalid modifier name"):
        registry.register(Modifier("a-b", True, str))
    # The host can remove the built-in modifier.
    with pytest.raises(FlyqlError, match="unknown template modifier: raw"):
        bind_params(
            parse("a = '${v:raw}'").root,
            {"v": "x"},
            interpolate=True,
            modifiers=ModifierRegistry(),
        )


@pytest.mark.parametrize("operator", ["=", "like", "ilike", "~"])
@pytest.mark.parametrize(
    "value", ["a.b", "50%_", "a\\b", "a\\", "(x|y)$", "[^]", "a\nb"]
)
def test_escaped_value_matches_only_itself(operator, value):
    """The pattern with an escaped value finds the value as text."""
    root = parse(
        f"a {operator} '" + ("^${v}$" if operator == "~" else "${v}") + "'"
    ).root
    bind_params(root, {"v": value}, interpolate=True)
    assert Evaluator().evaluate(root, Record({"a": value}))
    assert not Evaluator().evaluate(root, Record({"a": value + "x"}))
    assert not Evaluator().evaluate(root, Record({"a": "aXb"}))


def test_string_without_bind_stays_text():
    assert match("a = '${v}'", {"a": "${v}"})


def test_host_built_argument_is_read_as_a_quoted_string():
    root = parse("a|f('${v}') = 1").root
    expr = first_expression(root)
    expr.key.transformers[0].quoted_arguments = None
    bind_params(root, {"v": "x"}, interpolate=True)
    assert expr.key.transformers[0].arguments == ["x"]
