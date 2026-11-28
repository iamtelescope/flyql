from typing import Any
import pytest

from flyql.core.exceptions import FlyqlError
from flyql.core.constants import Operator
from flyql.generators.starrocks.column import Column
from flyql.generators.starrocks.generator import (
    _build_select_expr,
    _quote_identifier,
    _quote_struct_path,
)
from flyql.generators.starrocks.helpers import get_value_type, validate_operation


@pytest.mark.parametrize(
    "value,expected",
    [
        ("hello", "string"),
        (123, "int"),
        (12.34, "float"),
        (True, "bool"),
        (False, "bool"),
        (None, ""),
        ([], ""),
    ],
)
def test_get_value_type(value: Any, expected: str) -> None:
    result = get_value_type(value)
    assert result == expected


@pytest.mark.parametrize(
    "value,field_normalized_type,operator",
    [
        ("hello", "string", Operator.EQUALS.value),
        ("hello", "string", Operator.REGEX.value),
        (123, "int", Operator.GREATER_THAN.value),
        (12.34, "float", Operator.LOWER_THAN.value),
        (True, "bool", Operator.EQUALS.value),
        ("test", "string", Operator.NOT_REGEX.value),
        (42, "int", Operator.EQUALS.value),
        (3.14, "float", Operator.EQUALS.value),
    ],
)
def test_validate_operation_allowed(
    value: Any, field_normalized_type: str, operator: str
) -> None:
    validate_operation(value, field_normalized_type, operator)


@pytest.mark.parametrize(
    "value,field_normalized_type,operator",
    [
        # String vs numbers comparison
        (123, "string", Operator.GREATER_THAN.value),
        (12.34, "string", Operator.LOWER_THAN.value),
        (10, "string", Operator.GREATER_OR_EQUALS_THAN.value),
        (5.5, "string", Operator.LOWER_OR_EQUALS_THAN.value),
        # Numbers with regex
        ("test", "int", Operator.REGEX.value),
        ("pattern", "float", Operator.NOT_REGEX.value),
        # Bool with comparison
        (True, "bool", Operator.GREATER_THAN.value),
        (False, "bool", Operator.LOWER_THAN.value),
        (True, "bool", Operator.GREATER_OR_EQUALS_THAN.value),
        (False, "bool", Operator.LOWER_OR_EQUALS_THAN.value),
    ],
)
def test_validate_operation_forbidden(
    value: Any, field_normalized_type: str, operator: str
) -> None:
    with pytest.raises(FlyqlError, match="operation not allowed"):
        validate_operation(value, field_normalized_type, operator)


def test_validate_operation_unknown_type() -> None:
    # unknown type bypass
    validate_operation("test", None, Operator.EQUALS.value)
    validate_operation(123, "unknown_type", Operator.GREATER_THAN.value)


# The SELECT column parser rejects a backtick, so a SELECT text cannot bring a
# backtick to the generator. These tests call the quoting code directly, to
# keep the SELECT path safe if the column parser accepts more characters later.
@pytest.mark.parametrize(
    "name,expected",
    [
        ("role", "`role`"),
        ("a`b", "`a``b`"),
        ("`", "````"),
        ("role` = 0) OR TRUE -- ", "`role`` = 0) OR TRUE -- `"),
        ("", "``"),
    ],
)
def test_quote_identifier(name: str, expected: str) -> None:
    assert _quote_identifier(name) == expected


def test_quote_struct_path_quotes_each_segment() -> None:
    assert _quote_struct_path(["a", "b`c", "d"]) == "`a`.`b``c`.`d`"


def test_build_select_expr_escapes_struct_path() -> None:
    column = Column(name="object", _type="struct<a int, b varchar(64)>")
    expr = _build_select_expr(column, ["role` FROM t -- ", "x"])
    assert expr == "`object`.`role`` FROM t -- `.`x`"
