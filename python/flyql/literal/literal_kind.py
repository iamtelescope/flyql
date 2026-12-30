"""Parser AST literal-kind enum (renamed from ``flyql.types.ValueType``)."""

from enum import Enum


class LiteralKind(str, Enum):
    """Kind of literal recorded on a parsed Expression."""

    INTEGER = "int"
    BIGINT = "bigint"
    FLOAT = "float"
    STRING = "string"
    BOOLEAN = "bool"
    NULL = "null"
    ARRAY = "array"
    COLUMN = "column"
    # An ISO-8601 date or datetime without quotes. The value is its text.
    DATE = "date"
    FUNCTION = "function"
    PARAMETER = "parameter"
    # A query in which bind_params removed all conditions (see Unset). Its value
    # is true.
    CONSTANT = "constant"
