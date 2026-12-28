import math
import re
from typing import Any, ClassVar, List, Optional, Tuple

from flyql.flyql_type import Type

from .base import ArgSpec, Transformer, sql_string_literal


class UpperTransformer(Transformer):
    description: ClassVar[str] = "Convert the string to uppercase."

    @property
    def name(self) -> str:
        return "upper"

    @property
    def input_type(self) -> Type:
        return Type.String

    @property
    def output_type(self) -> Type:
        return Type.String

    def sql(
        self, dialect: str, column_ref: str, args: Optional[List[Any]] = None
    ) -> str:
        if dialect == "clickhouse":
            return f"upper({column_ref})"
        return f"UPPER({column_ref})"

    def apply(self, value: Any, args: Optional[List[Any]] = None) -> Any:
        return str(value).upper()


class LowerTransformer(Transformer):
    description: ClassVar[str] = "Convert the string to lowercase."

    @property
    def name(self) -> str:
        return "lower"

    @property
    def input_type(self) -> Type:
        return Type.String

    @property
    def output_type(self) -> Type:
        return Type.String

    def sql(
        self, dialect: str, column_ref: str, args: Optional[List[Any]] = None
    ) -> str:
        if dialect == "clickhouse":
            return f"lower({column_ref})"
        return f"LOWER({column_ref})"

    def apply(self, value: Any, args: Optional[List[Any]] = None) -> Any:
        return str(value).lower()


class LenTransformer(Transformer):
    description: ClassVar[str] = "Return the length of the string."

    @property
    def name(self) -> str:
        return "len"

    @property
    def input_type(self) -> Type:
        return Type.String

    @property
    def output_type(self) -> Type:
        return Type.Int

    def sql(
        self, dialect: str, column_ref: str, args: Optional[List[Any]] = None
    ) -> str:
        if dialect == "clickhouse":
            return f"length({column_ref})"
        return f"LENGTH({column_ref})"

    def apply(self, value: Any, args: Optional[List[Any]] = None) -> Any:
        return len(str(value))


class SplitTransformer(Transformer):
    arg_schema: ClassVar[Tuple[ArgSpec, ...]] = (
        ArgSpec(type=Type.String, required=False),
    )
    description: ClassVar[str] = "Split the string into an array by a delimiter."

    @property
    def name(self) -> str:
        return "split"

    @property
    def input_type(self) -> Type:
        return Type.String

    @property
    def output_type(self) -> Type:
        return Type.Array

    def sql(
        self, dialect: str, column_ref: str, args: Optional[List[Any]] = None
    ) -> str:
        a = args or []
        delimiter = a[0] if a else ","
        escaped = sql_string_literal(dialect, delimiter)
        if dialect == "clickhouse":
            if len(delimiter) == 1:
                return f"splitByChar({escaped}, {column_ref})"
            return f"splitByString({escaped}, {column_ref})"
        if dialect == "starrocks":
            return f"SPLIT({column_ref}, {escaped})"
        return f"STRING_TO_ARRAY({column_ref}, {escaped})"

    def apply(self, value: Any, args: Optional[List[Any]] = None) -> Any:
        a = args or []
        delimiter = a[0] if a else ","
        return str(value).split(delimiter)


# The text of an integer and of a decimal number, for the casts. The same
# rules in the three languages and in the SQL of PostgreSQL and StarRocks.
# \Z and not $: $ also matches before a newline at the end of the text.
# [0-9] and not \d: \d also matches the digits of other scripts.
_CAST_INT_RE = re.compile(r"^[+-]?[0-9]+\Z")
_CAST_FLOAT_RE = re.compile(r"^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?\Z")

# The same patterns as SQL text. They have no backslash, so a database that
# reads backslash escapes in a string literal gets the same pattern. The
# PostgreSQL pattern for a float has an exponent of 4 digits at most: the
# guard casts the text to numeric, and a larger exponent stops that cast.
_CAST_INT_PATTERN = "^[+-]?[0-9]+$"
_CAST_FLOAT_PATTERN = "^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?$"
_CAST_FLOAT_PATTERN_PG = "^[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]{1,4})?$"

_INT64_MIN = -(2**63)
_INT64_MAX = 2**63 - 1


def cast_to_int(value: Any) -> Optional[int]:
    """Convert a value to an integer with the rules of the ``int``
    transformer. Return None for a value that is not an integer in the range
    of a 64-bit integer: text that is not only an optional sign and digits, a
    number with a fraction, a boolean."""
    if isinstance(value, bool):
        return None
    result: int
    if isinstance(value, int):
        result = value
    elif isinstance(value, float):
        if not math.isfinite(value) or value != math.trunc(value):
            return None
        result = int(value)
    elif isinstance(value, str):
        if not _CAST_INT_RE.match(value):
            return None
        result = int(value)
    else:
        return None
    if result < _INT64_MIN or result > _INT64_MAX:
        return None
    return result


def cast_to_float(value: Any) -> Optional[float]:
    """Convert a value to a float with the rules of the ``float``
    transformer. Return None for a value that is not a finite number."""
    if isinstance(value, bool):
        return None
    result: float
    if isinstance(value, (int, float)):
        try:
            result = float(value)
        except OverflowError:
            return None
    elif isinstance(value, str):
        if not _CAST_FLOAT_RE.match(value):
            return None
        # A number out of range gives an infinity; the check below removes it.
        result = float(value)
    else:
        return None
    if not math.isfinite(result):
        return None
    return result


def _cast_int_sql(dialect: str, column_ref: str) -> str:
    if dialect == "clickhouse":
        return f"accurateCastOrNull({column_ref}, 'Int64')"
    if dialect == "starrocks":
        text = f"CAST({column_ref} AS VARCHAR)"
        return (
            f"(CASE WHEN regexp({text}, '{_CAST_INT_PATTERN}') "
            f"THEN CAST({text} AS BIGINT) END)"
        )
    text = f"({column_ref})::text"
    return (
        f"(CASE WHEN {text} ~ '{_CAST_INT_PATTERN}' THEN CASE WHEN {text}::numeric "
        f"BETWEEN -9223372036854775808 AND 9223372036854775807 "
        f"THEN {text}::bigint END END)"
    )


def _cast_float_sql(dialect: str, column_ref: str) -> str:
    if dialect == "clickhouse":
        cast = f"accurateCastOrNull({column_ref}, 'Float64')"
        return f"if(isFinite({cast}), {cast}, NULL)"
    if dialect == "starrocks":
        text = f"CAST({column_ref} AS VARCHAR)"
        return (
            f"(CASE WHEN regexp({text}, '{_CAST_FLOAT_PATTERN}') "
            f"AND abs(CAST({text} AS DOUBLE)) <= 1.7976931348623157E308 "
            f"THEN CAST({text} AS DOUBLE) END)"
        )
    text = f"({column_ref})::text"
    return (
        f"(CASE WHEN {text} ~ '{_CAST_FLOAT_PATTERN_PG}' THEN CASE "
        f"WHEN abs({text}::numeric) < 1e-307 THEN 0::double precision "
        f"WHEN abs({text}::numeric) <= 1.7976931348623157e308 "
        f"THEN {text}::double precision END END)"
    )


class IntTransformer(Transformer):
    """Cast a value to an integer. A value that is not an integer gives
    null: text with a fraction, text that is not a number, a number out of
    the range of a 64-bit integer."""

    description: ClassVar[str] = (
        "Convert the value to an integer. A value that is not an integer gives null."
    )

    @property
    def name(self) -> str:
        return "int"

    @property
    def input_type(self) -> Type:
        return Type.Any

    @property
    def output_type(self) -> Type:
        return Type.Int

    def sql(
        self, dialect: str, column_ref: str, args: Optional[List[Any]] = None
    ) -> str:
        return _cast_int_sql(dialect, column_ref)

    def apply(self, value: Any, args: Optional[List[Any]] = None) -> Any:
        return cast_to_int(value)


class ToIntTransformer(IntTransformer):
    """The transformer ``int`` with the name ``toint``."""

    description: ClassVar[str] = "The same as `int`."

    @property
    def name(self) -> str:
        return "toint"


class FloatTransformer(Transformer):
    """Cast a value to a float. A value that is not a finite number gives
    null."""

    description: ClassVar[str] = (
        "Convert the value to a float. A value that is not a number gives null."
    )

    @property
    def name(self) -> str:
        return "float"

    @property
    def input_type(self) -> Type:
        return Type.Any

    @property
    def output_type(self) -> Type:
        return Type.Float

    def sql(
        self, dialect: str, column_ref: str, args: Optional[List[Any]] = None
    ) -> str:
        return _cast_float_sql(dialect, column_ref)

    def apply(self, value: Any, args: Optional[List[Any]] = None) -> Any:
        return cast_to_float(value)


class ToFloatTransformer(FloatTransformer):
    """The transformer ``float`` with the name ``tofloat``."""

    description: ClassVar[str] = "The same as `float`."

    @property
    def name(self) -> str:
        return "tofloat"
