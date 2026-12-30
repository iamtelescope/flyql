import re
from dataclasses import dataclass, field
from typing import Any, List, Optional, Sequence, Tuple
from flyql.core.exceptions import FlyqlError
from flyql.core.constants import VALID_KEY_VALUE_OPERATORS, Operator
from flyql.core.key import Key
from flyql.core.parameter import Parameter
from flyql.core.range import Range
from flyql.literal import LiteralKind

DURATION_UNITS = ("s", "m", "h", "d", "w")
# The largest number of one duration unit. A larger number overflows the
# interval types of the databases, and in Go the week conversion.
MAX_DURATION_VALUE = 999_999_999
# The longest duration, in seconds (approximately 31 years). It applies to
# one duration and to the total of the durations of one ago() call. With
# this limit, "now minus the duration" is in the date range of ClickHouse,
# PostgreSQL and StarRocks.
MAX_DURATION_SECONDS = 999_999_999
DURATION_UNIT_SECONDS = {"s": 1, "m": 60, "h": 3_600, "d": 86_400, "w": 604_800}


def duration_too_large_message(text: str) -> str:
    return (
        f"duration {text} is too large — the limit is "
        f"{MAX_DURATION_SECONDS} seconds in total"
    )


def _duration_seconds(duration: Any) -> int:
    """Validate ``duration`` and return its length in seconds (not negative)."""
    value = getattr(duration, "value", None)
    unit = getattr(duration, "unit", None)
    if isinstance(value, bool) or not isinstance(value, int):
        raise FlyqlError(f"invalid duration value: {value!r}")
    if not -MAX_DURATION_VALUE <= value <= MAX_DURATION_VALUE:
        raise FlyqlError(f"invalid duration value: {value!r}")
    if not isinstance(unit, str) or unit not in DURATION_UNITS:
        raise FlyqlError(f"invalid duration unit: {unit!r}")
    seconds = abs(value) * DURATION_UNIT_SECONDS[unit]
    if seconds > MAX_DURATION_SECONDS:
        raise FlyqlError(duration_too_large_message(f"'{value}{unit}'"))
    return seconds


def validate_duration(duration: Any) -> None:
    """Raise FlyqlError if ``duration`` is not safe to put into SQL.

    The value must be an integer (not a bool, a string or a float) between
    -MAX_DURATION_VALUE and MAX_DURATION_VALUE, the unit one of
    DURATION_UNITS, and the duration not longer than MAX_DURATION_SECONDS.
    """
    _duration_seconds(duration)


def validate_durations(durations: Any) -> None:
    """Raise FlyqlError if the durations of one ago() call are not safe.

    Each duration must be valid (see ``validate_duration``) and their total
    must not be longer than MAX_DURATION_SECONDS. The SQL generators call
    this again before they write an interval, because a Duration object can
    change after its construction.
    """
    total = 0
    for duration in durations:
        total += _duration_seconds(duration)
    if total > MAX_DURATION_SECONDS:
        raise FlyqlError(duration_too_large_message("of ago()"))


@dataclass
class Duration:
    value: int
    unit: str

    def __post_init__(self) -> None:
        validate_duration(self)


@dataclass
class FunctionCall:
    name: str
    duration_args: list["Duration"] = field(default_factory=list)
    unit: str = ""
    timezone: str = ""
    parameter_args: list[Parameter] = field(default_factory=list)


INT64_MIN = -(2**63)
INT64_MAX = 2**63 - 1


_DAYS_IN_MONTH = (31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)
_DATE_LITERAL_RE = re.compile(
    r"([0-9]{4})-([0-9]{2})-([0-9]{2})"
    r"(?:T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]{1,9})?"
    r"(?:Z|[+-]([0-9]{2}):?([0-9]{2}))?)?"
)


def is_date_literal(text: str) -> bool:
    """Report if ``text`` is a correct ISO-8601 date or datetime: the form of
    a date without quotes. The same rule in the three languages."""
    match = _DATE_LITERAL_RE.fullmatch(text)
    if match is None:
        return False
    year, month, day, hour, minute, second, tz_hour, tz_minute = (
        int(group or 0) for group in match.groups()
    )
    if year < 1 or not 1 <= month <= 12:
        return False
    leap = year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)
    days = 29 if month == 2 and leap else _DAYS_IN_MONTH[month - 1]
    return (
        1 <= day <= days
        and hour <= 23
        and minute <= 59
        and second <= 59
        and tz_hour <= 23
        and tz_minute <= 59
    )


def convert_unquoted_value(
    value: str | int | float,
) -> Tuple[str | int | float, LiteralKind]:
    try:
        int_val = int(str(value))
        if INT64_MIN <= int_val <= INT64_MAX:
            return int_val, LiteralKind.INTEGER
        return int_val, LiteralKind.BIGINT
    except ValueError:
        pass
    try:
        return float(value), LiteralKind.FLOAT
    except ValueError:
        pass
    if isinstance(value, str) and is_date_literal(value):
        return value, LiteralKind.DATE
    return value, LiteralKind.COLUMN


class Expression:
    def __init__(
        self,
        key: Key,
        operator: str,
        value: "str | int | float | bool | None | FunctionCall | Parameter",
        value_is_string: bool | None,
        range: Optional[Range] = None,
        operator_range: Optional[Range] = None,
        value_range: Optional[Range] = None,
        value_ranges: Optional[List[Range]] = None,
        values: Optional[List[Any]] = None,
        values_type: Optional[str] = None,
        value_type: Optional[LiteralKind] = None,
        values_types: Optional[List[LiteralKind]] = None,
    ) -> None:
        if operator not in VALID_KEY_VALUE_OPERATORS:
            raise FlyqlError(f"invalid operator: {operator}")

        if not key.segments:
            raise FlyqlError("empty key")

        self.key = key
        self.operator = operator
        self.values: Optional[List[Any]] = values
        self.values_type: Optional[str] = values_type
        self.values_types: Optional[List[LiteralKind]] = values_types
        self.range = range if range is not None else Range(0, 0)
        self.operator_range = operator_range
        self.value_range = value_range
        self.value_ranges = value_ranges

        if value_type is not None:
            self.value: Any = value
            self.value_type: Optional[LiteralKind] = value_type
        elif operator in (Operator.IN.value, Operator.NOT_IN.value):
            self.value = None
            self.value_type = None
        elif (
            not value_is_string
            and value is not None
            and not isinstance(value, (FunctionCall, Parameter))
        ):
            self.value, self.value_type = convert_unquoted_value(value)
        else:
            self.value = value
            self.value_type = LiteralKind.STRING

    def __str__(self) -> str:
        if self.value_type == LiteralKind.CONSTANT:
            return "true" if self.value else "false"
        if isinstance(self.value, Parameter) and self.operator in (
            Operator.IN.value,
            Operator.NOT_IN.value,
        ):
            return f"{self.key.raw} {self.operator} ${self.value.name}"
        if self.operator in (Operator.IN.value, Operator.NOT_IN.value):
            return f"{self.key.raw} {self.operator} [{', '.join(str(v) for v in (self.values or []))}]"
        display_value = "null" if self.value is None else self.value
        return f"{self.key.raw}{self.operator}{display_value}"


def is_allowed_value(value: Any, allowed: Sequence[str]) -> bool:
    """Report if the allowlist of a column has the value. A boolean is `true` or
    `false`, as in the query. The Python text of it is accepted too."""
    if isinstance(value, bool) and str(value).lower() in allowed:
        return True
    return str(value) in allowed


def value_column_names(expression: Expression) -> List[str]:
    """Return the names of the columns on the value side of a condition: the
    value, and the elements of a list."""
    if expression.operator == Operator.TRUTHY.value:
        return []
    names = []
    if expression.value_type == LiteralKind.COLUMN:
        names.append(str(expression.value))
    for value, kind in zip(expression.values or [], expression.values_types or []):
        if kind == LiteralKind.COLUMN:
            names.append(str(value))
    return names
