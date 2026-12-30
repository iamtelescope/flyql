import math
import re
from dataclasses import dataclass, field
from typing import Any, Dict, List, Mapping, Optional, Tuple

from flyql.columns import parse as parse_columns
from flyql.core.exceptions import FlyqlError
from flyql.core.expression import (
    Expression,
    FunctionCall,
    Parameter,
    is_allowed_value,
    validate_durations,
    value_column_names,
)
from flyql.core.range import Range
from flyql.flyql_type import Type
from flyql.literal import LiteralKind
from flyql.core.key import Key, KeyTransformer, parse_key
from flyql.core.constants import (
    Operator,
    VALID_KEY_VALUE_OPERATORS,
    VALID_BOOL_OPERATORS,
)
from flyql.core.tree import Node

from flyql.generators._nested import (
    expand_columns,
    group_column_error,
    has_children,
    longest_prefix,
    resolve_nested_key,
)
from flyql.generators._paren import wrap_child
from flyql.generators._array_index import (
    parse_array_index,
    parse_canonical_index,
)
from flyql.generators.postgresql.column import Column
from flyql.generators.postgresql.helpers import (
    validate_operation,
    validate_in_list_types,
)
from flyql.generators.transformer_helpers import (
    TransformerBudget,
    refuse_unbound_arguments,
    apply_transformer_sql,
    falsy_sql,
    falsy_chain_value_sql,
    get_transformer_input_type,
    get_transformer_output_type,
    truthy_sql,
    truthy_value_sql,
    validate_transformer_chain,
)
from flyql.transformers.registry import TransformerRegistry

BOOL_OP_TO_SQL = {
    "and": "AND",
    "or": "OR",
}


@dataclass
class GeneratorOptions:
    default_timezone: str = "UTC"
    format: bool = False
    indent_char: str = " "
    indent_count: int = 2

    def indent_unit(self) -> str:
        return self.indent_char * max(self.indent_count, 0)


JSON_KEY_PATTERN = re.compile(r"^[a-zA-Z_][.a-zA-Z0-9_-]*$")

# BEL and VT have no entry: PostgreSQL has no \a or \v escape and would
# read them as the letters a and v. These characters go into the literal as is.
ESCAPE_CHARS_MAP = {
    "\b": "\\b",
    "\f": "\\f",
    "\r": "\\r",
    "\n": "\\n",
    "\t": "\\t",
    "\0": "\\0",
    "\\": "\\\\",
    "'": "\\'",
}


def validate_json_path_part(part: str, quoted: bool) -> None:
    if quoted:
        return
    if not part:
        raise FlyqlError("invalid JSON path part")
    try:
        parse_canonical_index(part)
        return
    except ValueError:
        pass
    if not JSON_KEY_PATTERN.fullmatch(part):
        raise FlyqlError("invalid JSON path part")


def validate_operator(op: str) -> None:
    if op not in VALID_KEY_VALUE_OPERATORS:
        raise FlyqlError(f"invalid operator: {op}")


def validate_bool_operator(op: str) -> None:
    if op not in VALID_BOOL_OPERATORS:
        raise FlyqlError(f"invalid bool operator: {op}")


def _is_null_comparison(expression: Expression) -> bool:
    return expression.value_type == LiteralKind.NULL and expression.operator in (
        Operator.EQUALS.value,
        Operator.NOT_EQUALS.value,
    )


def _null_test_sql(expression: Expression, leaf_expr: str) -> str:
    """Return the null test for a nested value. PostgreSQL gives NULL for a
    missing key, for an index after the end and for a JSON null."""
    if expression.operator == Operator.EQUALS.value:
        return f"{leaf_expr} IS NULL"
    return f"{leaf_expr} IS NOT NULL"


_JSONB_TYPE_OF_INPUT = {
    Type.String: "string",
    Type.Int: "number",
    Type.Float: "number",
    Type.Bool: "boolean",
}


DURATION_UNIT_TO_PG = {
    "s": "seconds",
    "m": "minutes",
    "h": "hours",
    "d": "days",
}


def _function_call_to_sql(fc: FunctionCall, default_timezone: str = "UTC") -> str:
    def resolve_tz(explicit: str) -> str:
        if explicit:
            return explicit
        return default_timezone or "UTC"

    if fc.name == "ago":
        parts = []
        # The objects can change after their construction.
        validate_durations(fc.duration_args)
        for d in fc.duration_args:
            val = d.value
            unit = d.unit
            if unit == "w":
                val = val * 7
                unit = "d"
            pg_unit = DURATION_UNIT_TO_PG.get(unit)
            if pg_unit is None:
                raise FlyqlError(f"unsupported duration unit: {unit}")
            parts.append(f"INTERVAL '{val} {pg_unit}'")
        return "(NOW() - " + " - ".join(parts) + ")"
    elif fc.name == "now":
        return "NOW()"
    elif fc.name == "today":
        tz = resolve_tz(fc.timezone)
        return f"(NOW() AT TIME ZONE {escape_param(tz)})::date"
    elif fc.name == "startOf":
        tz = resolve_tz(fc.timezone)
        escaped_tz = escape_param(tz)
        if fc.unit == "day":
            return f"date_trunc('day', NOW() AT TIME ZONE {escaped_tz}) AT TIME ZONE {escaped_tz}"
        elif fc.unit == "week":
            return f"date_trunc('week', NOW() AT TIME ZONE {escaped_tz}) AT TIME ZONE {escaped_tz}"
        elif fc.unit == "month":
            return f"date_trunc('month', NOW() AT TIME ZONE {escaped_tz}) AT TIME ZONE {escaped_tz}"
        else:
            raise FlyqlError(f"unsupported startOf unit: {fc.unit}")
    else:
        raise FlyqlError(f"unsupported function: {fc.name}")


def _escape_like_param(value: str) -> str:
    s = str(value)
    like_escaped = ""
    i = 0
    while i < len(s):
        c = s[i]
        if c == "\\":
            if i + 1 < len(s) and s[i + 1] in ("%", "_"):
                like_escaped += c + s[i + 1]
                i += 2
                continue
            else:
                like_escaped += "\\\\"
        else:
            like_escaped += c
        i += 1
    return escape_param(like_escaped)


def escape_param(item: Any) -> str:
    if item is None:
        return "NULL"
    elif isinstance(item, str):
        # ESCAPE_CHARS_MAP uses C-style backslash escapes (\', \\, \n, ...), which
        # are only interpreted inside a PostgreSQL escape-string literal (E'...').
        # A plain '...' literal under standard_conforming_strings (the default)
        # treats backslashes literally, so a value containing a quote would
        # produce invalid SQL / allow injection. Use E'...' only when the value
        # actually needs an escape; plain values stay '...'.
        escaped = "".join(ESCAPE_CHARS_MAP.get(c, c) for c in item)
        if any(c in ESCAPE_CHARS_MAP for c in item):
            return f"E'{escaped}'"
        return f"'{escaped}'"
    elif isinstance(item, bool):
        return "true" if item else "false"
    elif isinstance(item, float):
        if not math.isfinite(item):
            raise FlyqlError(f"unsupported numeric value for escape_param: {item}")
        return str(int(item)) if item == int(item) else str(item)
    elif isinstance(item, int):
        return str(item)
    else:
        raise FlyqlError(f"unsupported type for escape_param: {type(item).__name__}")


def escape_identifier(name: str) -> str:
    escaped = name.replace('"', '""')
    return f'"{escaped}"'


def get_identifier(column: Column) -> str:
    if column.raw_identifier:
        return column.raw_identifier
    return escape_identifier(column.name)


def _build_jsonb_path(
    identifier: str, path_parts: List[str], quoted: List[bool]
) -> str:
    if not path_parts:
        return identifier
    result = identifier
    for i, part in enumerate(path_parts):
        is_quoted = i < len(quoted) and quoted[i]
        is_last = i == len(path_parts) - 1
        if not is_quoted:
            try:
                idx = parse_canonical_index(part)
                result += f"->>{idx}" if is_last else f"->{idx}"
                continue
            except ValueError:
                pass
        escaped = escape_param(part)
        result += f"->>{escaped}" if is_last else f"->{escaped}"
    return result


def _build_jsonb_path_raw(
    identifier: str, path_parts: List[str], quoted: List[bool]
) -> str:
    if not path_parts:
        return identifier
    result = identifier
    for i, part in enumerate(path_parts):
        is_quoted = i < len(quoted) and quoted[i]
        if not is_quoted:
            try:
                idx = parse_canonical_index(part)
                result += f"->{idx}"
                continue
            except ValueError:
                pass
        escaped = escape_param(part)
        result += f"->{escaped}"
    return result


def expression_to_sql_simple(
    expression: Expression,
    columns: Mapping[str, Column],
    registry: Optional[TransformerRegistry] = None,
    default_timezone: str = "UTC",
) -> str:
    column_name = expression.key.segments[0]
    if column_name not in columns:
        raise FlyqlError(f"unknown column: {column_name}")

    column = columns[column_name]

    if expression.value_type == LiteralKind.FUNCTION:
        if expression.key.is_segmented:
            raise FlyqlError("temporal functions are not supported with segmented keys")
        fc = expression.value
        if not isinstance(fc, FunctionCall):
            raise FlyqlError("expected FunctionCall value for function type")
        if column.flyql_type is not None and column.flyql_type != Type.Date:
            raise FlyqlError(
                f"temporal function '{fc.name}' is not valid for column "
                f"'{column_name}' of type '{column.flyql_type}'"
            )
        value = _function_call_to_sql(fc, default_timezone)
        identifier = get_identifier(column)
        if expression.key.transformers:
            validate_transformer_chain(expression.key.transformers, registry=registry)
            identifier = apply_transformer_sql(
                identifier, expression.key.transformers, "postgresql", registry=registry
            )
        return f"{identifier} {expression.operator} {value}"

    rhs_ref = None
    if expression.value_type == LiteralKind.COLUMN:
        rhs_ref = _resolve_rhs_column_ref(str(expression.value), columns)

    if rhs_ref is not None:
        identifier = get_identifier(column)
        if expression.key.transformers:
            validate_transformer_chain(expression.key.transformers, registry=registry)
            identifier = apply_transformer_sql(
                identifier, expression.key.transformers, "postgresql", registry=registry
            )
        if expression.operator == Operator.REGEX.value:
            return f"{identifier} ~ {rhs_ref}"
        elif expression.operator == Operator.NOT_REGEX.value:
            return f"{identifier} !~ {rhs_ref}"
        elif expression.operator in (
            Operator.LIKE.value,
            Operator.NOT_LIKE.value,
            Operator.ILIKE.value,
            Operator.NOT_ILIKE.value,
        ):
            like_op = {
                Operator.LIKE.value: "LIKE",
                Operator.NOT_LIKE.value: "NOT LIKE",
                Operator.ILIKE.value: "ILIKE",
                Operator.NOT_ILIKE.value: "NOT ILIKE",
            }[expression.operator]
            return f"{identifier} {like_op} {rhs_ref}"
        else:
            return f"{identifier} {expression.operator} {rhs_ref}"
    else:
        # The values allowlist constrains equality values only: patterns
        # (like/regex) and null presence predicates are not domain values.
        if (
            expression.operator in (Operator.EQUALS.value, Operator.NOT_EQUALS.value)
            and expression.value_type != LiteralKind.NULL
            and column.values
            and not is_allowed_value(expression.value, column.values)
        ):
            raise FlyqlError(f"unknown value: {expression.value}")

        if column.flyql_type is not None and not expression.key.transformers:
            validate_operation(expression.value, column.flyql_type, expression.operator)

        identifier = get_identifier(column)
        if expression.key.transformers:
            validate_transformer_chain(expression.key.transformers, registry=registry)
            identifier = apply_transformer_sql(
                identifier, expression.key.transformers, "postgresql", registry=registry
            )

        if expression.operator == Operator.REGEX.value:
            value = escape_param(str(expression.value))
            return f"{identifier} ~ {value}"
        elif expression.operator == Operator.NOT_REGEX.value:
            value = escape_param(str(expression.value))
            return f"{identifier} !~ {value}"
        elif expression.operator == Operator.LIKE.value:
            value = _escape_like_param(expression.value)
            return f"{identifier} LIKE {value}"
        elif expression.operator == Operator.NOT_LIKE.value:
            value = _escape_like_param(expression.value)
            return f"{identifier} NOT LIKE {value}"
        elif expression.operator == Operator.ILIKE.value:
            value = _escape_like_param(expression.value)
            return f"{identifier} ILIKE {value}"
        elif expression.operator == Operator.NOT_ILIKE.value:
            value = _escape_like_param(expression.value)
            return f"{identifier} NOT ILIKE {value}"
        elif expression.operator in (Operator.EQUALS.value, Operator.NOT_EQUALS.value):
            if expression.value_type == LiteralKind.NULL:
                return (
                    f"{identifier} IS NULL"
                    if expression.operator == Operator.EQUALS.value
                    else f"{identifier} IS NOT NULL"
                )
            elif expression.value_type == LiteralKind.BOOLEAN:
                bool_literal = "TRUE" if expression.value else "FALSE"
                return f"{identifier} {expression.operator} {bool_literal}"
            else:
                value = escape_param(expression.value)
                return f"{identifier} {expression.operator} {value}"
        else:
            value = escape_param(expression.value)
            return f"{identifier} {expression.operator} {value}"


_LIKE_OPS = frozenset(
    {
        Operator.LIKE.value,
        Operator.NOT_LIKE.value,
        Operator.ILIKE.value,
        Operator.NOT_ILIKE.value,
    }
)


def expression_to_sql_segmented(
    expression: Expression, columns: Mapping[str, Column]
) -> str:
    column_name = expression.key.segments[0]
    if column_name not in columns:
        raise FlyqlError(f"unknown column: {column_name}")

    column = columns[column_name]

    if (
        column.flyql_type is not None
        and column.flyql_type != Type.JSONString
        and not expression.key.transformers
    ):
        validate_operation(expression.value, column.flyql_type, expression.operator)

    identifier = get_identifier(column)

    def _escape_value(v: Any) -> str:
        if expression.operator in _LIKE_OPS:
            return _escape_like_param(v)
        return escape_param(v)

    if (column.flyql_type == Type.JSON) or column.flyql_type == Type.JSONString:
        cast_identifier = (
            f"({identifier}::jsonb)"
            if column.flyql_type == Type.JSONString
            else identifier
        )
        json_path = expression.key.segments[1:]
        json_path_quoted = expression.key.quoted_segments[1:]
        for i, part in enumerate(json_path):
            validate_json_path_part(
                part, json_path_quoted[i] if i < len(json_path_quoted) else False
            )

        path_expr = _build_jsonb_path(cast_identifier, json_path, json_path_quoted)
        if expression.key.transformers:
            path_expr = apply_transformer_sql(
                path_expr, expression.key.transformers, "postgresql"
            )
        rhs_ref = None
        if expression.value_type == LiteralKind.COLUMN:
            rhs_ref = _resolve_rhs_column_ref(str(expression.value), columns)

        if rhs_ref is not None:
            if expression.operator == Operator.REGEX.value:
                return f"{path_expr} ~ {rhs_ref}"
            elif expression.operator == Operator.NOT_REGEX.value:
                return f"{path_expr} !~ {rhs_ref}"
            else:
                return f"{path_expr} {expression.operator} {rhs_ref}"

        if _is_null_comparison(expression):
            return _null_test_sql(expression, path_expr)

        value = _escape_value(expression.value)

        if expression.operator == Operator.REGEX.value:
            return f"{path_expr} ~ {value}"
        elif expression.operator == Operator.NOT_REGEX.value:
            return f"{path_expr} !~ {value}"
        elif expression.key.transformers:
            # The transformer reads the JSON value, so the type guard is for
            # the input of the first transformer and not for the type of
            # the right-hand value. The transformed expression has the
            # output type of the transformer and needs no cast.
            comparison = f"{path_expr} {expression.operator} {value}"
            input_type = get_transformer_input_type(expression.key.transformers)
            jsonb_type = (
                _JSONB_TYPE_OF_INPUT.get(input_type) if input_type is not None else None
            )
            if jsonb_type is None:
                return comparison
            jsonb_raw = _build_jsonb_path_raw(
                cast_identifier, json_path, json_path_quoted
            )
            return f"(jsonb_typeof({jsonb_raw}) = '{jsonb_type}' AND {comparison})"
        elif isinstance(expression.value, (int, float)) and not isinstance(
            expression.value, bool
        ):
            jsonb_raw = _build_jsonb_path_raw(
                cast_identifier, json_path, json_path_quoted
            )
            return (
                f"(jsonb_typeof({jsonb_raw}) = 'number' AND "
                f"({path_expr})::numeric {expression.operator} {value})"
            )
        elif isinstance(expression.value, str):
            jsonb_raw = _build_jsonb_path_raw(
                cast_identifier, json_path, json_path_quoted
            )
            return (
                f"(jsonb_typeof({jsonb_raw}) = 'string' AND "
                f"{path_expr} {expression.operator} {value})"
            )
        elif isinstance(expression.value, bool):
            jsonb_raw = _build_jsonb_path_raw(
                cast_identifier, json_path, json_path_quoted
            )
            return (
                f"(jsonb_typeof({jsonb_raw}) = 'boolean' AND "
                f"({path_expr})::boolean {expression.operator} {value})"
            )
        else:
            return f"{path_expr} {expression.operator} {value}"

    elif column.flyql_type == Type.Map:
        map_key = ".".join(expression.key.segments[1:])
        escaped_map_key = escape_param(map_key)
        rhs_ref = None
        if expression.value_type == LiteralKind.COLUMN:
            rhs_ref = _resolve_rhs_column_ref(str(expression.value), columns)
        value = rhs_ref if rhs_ref is not None else _escape_value(expression.value)
        access_expr = f"{identifier}->{escaped_map_key}"
        if expression.key.transformers:
            access_expr = apply_transformer_sql(
                access_expr, expression.key.transformers, "postgresql"
            )

        if _is_null_comparison(expression):
            return _null_test_sql(expression, access_expr)
        if expression.operator == Operator.REGEX.value:
            return f"{access_expr} ~ {value}"
        elif expression.operator == Operator.NOT_REGEX.value:
            return f"{access_expr} !~ {value}"
        else:
            return f"{access_expr} {expression.operator} {value}"

    elif column.flyql_type == Type.Array:
        array_index_str = ".".join(expression.key.segments[1:])
        try:
            array_index = parse_array_index(array_index_str)
        except ValueError as err:
            raise FlyqlError(
                f"invalid array index, expected number: {array_index_str}"
            ) from err
        rhs_ref = None
        if expression.value_type == LiteralKind.COLUMN:
            rhs_ref = _resolve_rhs_column_ref(str(expression.value), columns)
        value = rhs_ref if rhs_ref is not None else _escape_value(expression.value)
        pg_index = array_index + 1
        access_expr = f"{identifier}[{pg_index}]"
        if expression.key.transformers:
            access_expr = apply_transformer_sql(
                access_expr, expression.key.transformers, "postgresql"
            )

        if _is_null_comparison(expression):
            return _null_test_sql(expression, access_expr)
        if expression.operator == Operator.REGEX.value:
            return f"{access_expr} ~ {value}"
        elif expression.operator == Operator.NOT_REGEX.value:
            return f"{access_expr} !~ {value}"
        else:
            return f"{access_expr} {expression.operator} {value}"

    else:
        raise FlyqlError("path search for unsupported column type")


def _validate_in_list_against_allowed_values(
    expression: Expression, allowed: List[str], columns: Mapping[str, Column]
) -> None:
    """Check in/not-in list elements against the column's values allowlist.

    Null elements and resolvable column references are not domain values
    and are skipped.
    """
    if not expression.values:
        return
    for i, v in enumerate(expression.values):
        if expression.values_types is not None and i < len(expression.values_types):
            if expression.values_types[i] == LiteralKind.NULL:
                continue
            if expression.values_types[i] == LiteralKind.COLUMN:
                if _resolve_rhs_column_ref(str(v), columns) is not None:
                    continue
        if not is_allowed_value(v, allowed):
            raise FlyqlError(f"unknown value: {v}")


def in_expression_to_sql_where(
    expression: Expression, columns: Mapping[str, Column]
) -> str:
    is_not_in = expression.operator == Operator.NOT_IN.value

    if not expression.values:
        return "TRUE" if is_not_in else "FALSE"

    column_name = expression.key.segments[0]
    if column_name not in columns:
        raise FlyqlError(f"unknown column: {column_name}")

    column = columns[column_name]

    if column.values and not expression.key.is_segmented:
        _validate_in_list_against_allowed_values(expression, column.values, columns)

    # A date has the same result as its text in quotes.
    kinds = {
        LiteralKind.STRING if kind == LiteralKind.DATE else kind
        for kind in expression.values_types or ()
    }
    is_heterogeneous = len(kinds) > 1
    if (
        column.flyql_type is not None
        and not expression.key.is_segmented
        and not is_heterogeneous
        and LiteralKind.COLUMN not in (expression.values_types or ())
        and not expression.key.transformers
    ):
        validate_in_list_types(expression.values, column.flyql_type)

    values_parts: List[str] = []
    for i, v in enumerate(expression.values):
        rhs_ref = None
        if (
            expression.values_types is not None
            and i < len(expression.values_types)
            and expression.values_types[i] == LiteralKind.COLUMN
        ):
            rhs_ref = _resolve_rhs_column_ref(str(v), columns)
        values_parts.append(rhs_ref if rhs_ref is not None else escape_param(v))
    values_sql = ", ".join(values_parts)
    sql_op = "NOT IN" if is_not_in else "IN"
    identifier = get_identifier(column)

    if expression.key.is_segmented:
        if (column.flyql_type == Type.JSON) or column.flyql_type == Type.JSONString:
            cast_identifier = (
                f"({identifier}::jsonb)"
                if column.flyql_type == Type.JSONString
                else identifier
            )
            json_path = expression.key.segments[1:]
            json_path_quoted = expression.key.quoted_segments[1:]
            for i, part in enumerate(json_path):
                validate_json_path_part(
                    part, json_path_quoted[i] if i < len(json_path_quoted) else False
                )
            path_expr = _build_jsonb_path(cast_identifier, json_path, json_path_quoted)
            if expression.key.transformers:
                path_expr = apply_transformer_sql(
                    path_expr, expression.key.transformers, "postgresql"
                )
            return f"{path_expr} {sql_op} ({values_sql})"
        elif column.flyql_type == Type.Map:
            map_key = ".".join(expression.key.segments[1:])
            escaped_map_key = escape_param(map_key)
            leaf_expr = f"{identifier}->{escaped_map_key}"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "postgresql"
                )
            return f"{leaf_expr} {sql_op} ({values_sql})"
        elif column.flyql_type == Type.Array:
            array_index_str = ".".join(expression.key.segments[1:])
            try:
                array_index = parse_array_index(array_index_str)
            except ValueError as err:
                raise FlyqlError(
                    f"invalid array index, expected number: {array_index_str}"
                ) from err
            leaf_expr = f"{identifier}[{array_index + 1}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "postgresql"
                )
            return f"{leaf_expr} {sql_op} ({values_sql})"
        else:
            raise FlyqlError("path search for unsupported column type")

    if expression.key.transformers:
        identifier = apply_transformer_sql(
            identifier, expression.key.transformers, "postgresql"
        )
    return f"{identifier} {sql_op} ({values_sql})"


def truthy_expression_to_sql_where(
    expression: Expression, columns: Mapping[str, Column]
) -> str:
    column_name = expression.key.segments[0]
    if column_name not in columns:
        raise FlyqlError(f"unknown column: {column_name}")

    column = columns[column_name]
    identifier = get_identifier(column)

    # The transformer chain sets the type of the value. With no transformer,
    # out_type is None and the nested value is tested as a string.
    out_type = get_transformer_output_type(expression.key.transformers)

    if expression.key.is_segmented:
        if (column.flyql_type == Type.JSON) or column.flyql_type == Type.JSONString:
            cast_identifier = (
                f"({identifier}::jsonb)"
                if column.flyql_type == Type.JSONString
                else identifier
            )
            json_path = expression.key.segments[1:]
            json_path_quoted = expression.key.quoted_segments[1:]
            for i, part in enumerate(json_path):
                validate_json_path_part(
                    part, json_path_quoted[i] if i < len(json_path_quoted) else False
                )
            path_expr = _build_jsonb_path(cast_identifier, json_path, json_path_quoted)
            if expression.key.transformers:
                path_expr = apply_transformer_sql(
                    path_expr, expression.key.transformers, "postgresql"
                )
            return truthy_sql(path_expr, out_type)
        elif column.flyql_type == Type.Map:
            map_key = ".".join(expression.key.segments[1:])
            escaped_map_key = escape_param(map_key)
            leaf_expr = f"{identifier}->{escaped_map_key}"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "postgresql"
                )
            return (
                f"({identifier} ? {escaped_map_key} AND "
                f"{truthy_value_sql(leaf_expr, out_type)})"
            )
        elif column.flyql_type == Type.Array:
            array_index_str = ".".join(expression.key.segments[1:])
            try:
                array_index = parse_array_index(array_index_str)
            except ValueError as err:
                raise FlyqlError(
                    f"invalid array index, expected number: {array_index_str}"
                ) from err
            pg_index = array_index + 1
            leaf_expr = f"{identifier}[{pg_index}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "postgresql"
                )
            return (
                f"(array_length({identifier}, 1) >= {pg_index} AND "
                f"{truthy_value_sql(leaf_expr, out_type)})"
            )
        else:
            raise FlyqlError("path search for unsupported column type")

    if expression.key.transformers:
        col_ref = apply_transformer_sql(
            identifier, expression.key.transformers, "postgresql"
        )
        return truthy_sql(col_ref, out_type)

    if column.flyql_type == Type.JSONString:
        empty_obj = "'{}'::jsonb"
        return (
            f"({identifier} IS NOT NULL AND {identifier} != '' AND "
            f"CASE jsonb_typeof({identifier}::jsonb) "
            f"WHEN 'array' THEN jsonb_array_length({identifier}::jsonb) > 0 "
            f"WHEN 'object' THEN {identifier}::jsonb != {empty_obj} "
            f"ELSE false END)"
        )

    if column.flyql_type == Type.Bool:
        return identifier
    elif column.flyql_type == Type.String:
        return f"({identifier} IS NOT NULL AND {identifier} != '')"
    elif column.flyql_type in (Type.Int, Type.Float):
        return f"({identifier} IS NOT NULL AND {identifier} != 0)"
    elif column.flyql_type == Type.Date:
        return f"({identifier} IS NOT NULL)"
    else:
        return f"({identifier} IS NOT NULL)"


def falsy_expression_to_sql_where(
    expression: Expression, columns: Mapping[str, Column]
) -> str:
    """Generate SQL for a falsy check (the negation of a truthy check)."""
    return _falsy_expression_to_sql_where(expression, expand_columns(columns))


def _falsy_expression_to_sql_where(
    expression: Expression, columns: Mapping[str, Column]
) -> str:
    # The tree walk calls this function directly for `not <truthy>`, so the
    # key is not resolved yet. `columns` must come from expand_columns.
    expression = resolve_nested_key(expression, columns)
    column_name = expression.key.segments[0]
    if column_name not in columns:
        raise FlyqlError(f"unknown column: {column_name}")

    column = columns[column_name]
    identifier = get_identifier(column)

    out_type = get_transformer_output_type(expression.key.transformers)

    if expression.key.is_segmented:
        if (column.flyql_type == Type.JSON) or column.flyql_type == Type.JSONString:
            cast_identifier = (
                f"({identifier}::jsonb)"
                if column.flyql_type == Type.JSONString
                else identifier
            )
            json_path = expression.key.segments[1:]
            json_path_quoted = expression.key.quoted_segments[1:]
            for i, part in enumerate(json_path):
                validate_json_path_part(
                    part, json_path_quoted[i] if i < len(json_path_quoted) else False
                )
            path_expr = _build_jsonb_path(cast_identifier, json_path, json_path_quoted)
            if expression.key.transformers:
                path_expr = apply_transformer_sql(
                    path_expr, expression.key.transformers, "postgresql"
                )
            return falsy_sql(path_expr, out_type)
        elif column.flyql_type == Type.Map:
            map_key = ".".join(expression.key.segments[1:])
            escaped_map_key = escape_param(map_key)
            leaf_expr = f"{identifier}->{escaped_map_key}"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "postgresql"
                )
            return (
                f"(NOT ({identifier} ? {escaped_map_key}) OR "
                f"{falsy_chain_value_sql(leaf_expr, expression.key.transformers)})"
            )
        elif column.flyql_type == Type.Array:
            array_index_str = ".".join(expression.key.segments[1:])
            try:
                array_index = parse_array_index(array_index_str)
            except ValueError as err:
                raise FlyqlError(
                    f"invalid array index, expected number: {array_index_str}"
                ) from err
            pg_index = array_index + 1
            leaf_expr = f"{identifier}[{pg_index}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "postgresql"
                )
            return (
                f"(array_length({identifier}, 1) < {pg_index} OR "
                f"{falsy_chain_value_sql(leaf_expr, expression.key.transformers)})"
            )
        else:
            raise FlyqlError("path search for unsupported column type")

    if expression.key.transformers:
        col_ref = apply_transformer_sql(
            identifier, expression.key.transformers, "postgresql"
        )
        return falsy_sql(col_ref, out_type)

    if column.flyql_type == Type.JSONString:
        empty_obj = "'{}'::jsonb"
        return (
            f"({identifier} IS NULL OR {identifier} = '' OR "
            f"CASE jsonb_typeof({identifier}::jsonb) "
            f"WHEN 'array' THEN jsonb_array_length({identifier}::jsonb) = 0 "
            f"WHEN 'object' THEN {identifier}::jsonb = {empty_obj} "
            f"ELSE true END)"
        )

    if column.flyql_type == Type.Bool:
        return f"NOT {identifier}"
    elif column.flyql_type == Type.String:
        return f"({identifier} IS NULL OR {identifier} = '')"
    elif column.flyql_type in (Type.Int, Type.Float):
        return f"({identifier} IS NULL OR {identifier} = 0)"
    elif column.flyql_type == Type.Date:
        return f"({identifier} IS NULL)"
    else:
        return f"({identifier} IS NULL)"


def has_expression_to_sql_where(
    expression: Expression, columns: Mapping[str, Column]
) -> str:
    column_name = expression.key.segments[0]
    if column_name not in columns:
        raise FlyqlError(f"unknown column: {column_name}")

    column = columns[column_name]
    is_not_has = expression.operator == Operator.NOT_HAS.value
    identifier = get_identifier(column)
    rhs_ref = None
    if expression.value_type == LiteralKind.COLUMN:
        rhs_ref = _resolve_rhs_column_ref(str(expression.value), columns)
    value = rhs_ref if rhs_ref is not None else escape_param(expression.value)

    if expression.key.is_segmented:
        if (column.flyql_type == Type.JSON) or column.flyql_type == Type.JSONString:
            cast_identifier = (
                f"({identifier}::jsonb)"
                if column.flyql_type == Type.JSONString
                else identifier
            )
            json_path = expression.key.segments[1:]
            json_path_quoted = expression.key.quoted_segments[1:]
            for i, part in enumerate(json_path):
                validate_json_path_part(
                    part, json_path_quoted[i] if i < len(json_path_quoted) else False
                )
            path_expr = _build_jsonb_path(cast_identifier, json_path, json_path_quoted)
            if expression.key.transformers:
                path_expr = apply_transformer_sql(
                    path_expr, expression.key.transformers, "postgresql"
                )
            if is_not_has:
                return f"position({value} in {path_expr}) = 0"
            return f"position({value} in {path_expr}) > 0"
        elif column.flyql_type == Type.Map:
            map_key = ".".join(expression.key.segments[1:])
            escaped_map_key = escape_param(map_key)
            leaf_expr = f"{identifier}->{escaped_map_key}"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "postgresql"
                )
            if is_not_has:
                return f"position({value} in {leaf_expr}) = 0"
            return f"position({value} in {leaf_expr}) > 0"
        elif column.flyql_type == Type.Array:
            array_index_str = ".".join(expression.key.segments[1:])
            try:
                array_index = parse_array_index(array_index_str)
            except ValueError as err:
                raise FlyqlError(
                    f"invalid array index, expected number: {array_index_str}"
                ) from err
            pg_index = array_index + 1
            leaf_expr = f"{identifier}[{pg_index}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "postgresql"
                )
            if is_not_has:
                return f"position({value} in {leaf_expr}) = 0"
            return f"position({value} in {leaf_expr}) > 0"
        else:
            raise FlyqlError("path search for unsupported column type")

    if expression.key.transformers:
        identifier = apply_transformer_sql(
            identifier, expression.key.transformers, "postgresql"
        )

    is_array_result = column.flyql_type == Type.Array
    out_type = get_transformer_output_type(expression.key.transformers)
    if out_type and out_type.value == "array":
        is_array_result = True

    if is_array_result:
        if is_not_has:
            return f"NOT ({value} = ANY({identifier}))"
        return f"{value} = ANY({identifier})"
    elif (column.flyql_type == Type.JSON) or column.flyql_type == Type.JSONString:
        cast_identifier = (
            f"({identifier}::jsonb)"
            if column.flyql_type == Type.JSONString
            else identifier
        )
        if is_not_has:
            return f"NOT ({cast_identifier} ? {value})"
        return f"{cast_identifier} ? {value}"
    elif column.flyql_type == Type.Map:
        if is_not_has:
            return f"NOT ({identifier} ? {value})"
        return f"{identifier} ? {value}"
    elif column.flyql_type == Type.String:
        if is_not_has:
            return f"({identifier} IS NULL OR position({value} in {identifier}) = 0)"
        return f"position({value} in {identifier}) > 0"
    else:
        raise FlyqlError(
            f"has operator is not supported for column type: {column.flyql_type}"
        )


def expression_to_sql_where(
    expression: Expression,
    columns: Mapping[str, Column],
    registry: Optional[TransformerRegistry] = None,
    default_timezone: str = "UTC",
) -> str:
    return _expression_to_sql_where(
        expression,
        expand_columns(columns),
        registry=registry,
        default_timezone=default_timezone,
    )


def _expression_to_sql_where(
    expression: Expression,
    columns: Mapping[str, Column],
    registry: Optional[TransformerRegistry] = None,
    default_timezone: str = "UTC",
) -> str:
    """Generate the SQL of one expression. ``columns`` must come from
    expand_columns."""
    if expression.value_type == LiteralKind.CONSTANT:
        return "TRUE" if expression.value else "FALSE"
    expression = resolve_nested_key(expression, columns)
    if expression.value_type == LiteralKind.PARAMETER:
        if isinstance(expression.value, Parameter):
            raise FlyqlError(
                f"unbound parameter '${expression.value.name}' — call bind_params() before generating SQL"
            )
        raise FlyqlError("unbound parameter — call bind_params() before generating SQL")

    if expression.values is not None:
        for v in expression.values:
            if isinstance(v, Parameter):
                raise FlyqlError(
                    f"unbound parameter '${v.name}' in IN list — call bind_params() before generating SQL"
                )

    if isinstance(expression.value, FunctionCall) and expression.value.parameter_args:
        raise FlyqlError(
            f"unbound parameter(s) in function {expression.value.name}() — call bind_params() before generating SQL"
        )

    refuse_unbound_arguments(expression.key.transformers)
    _check_value_columns(expression, columns)

    # Validate the operator before all branches: some branches put the
    # operator text into the SQL.
    validate_operator(expression.operator)
    if expression.operator == Operator.TRUTHY.value:
        return truthy_expression_to_sql_where(expression, columns)
    if expression.operator in (Operator.IN.value, Operator.NOT_IN.value):
        return in_expression_to_sql_where(expression, columns)
    if expression.operator in (Operator.HAS.value, Operator.NOT_HAS.value):
        return has_expression_to_sql_where(expression, columns)
    if expression.key.is_segmented:
        return expression_to_sql_segmented(expression, columns)
    return expression_to_sql_simple(
        expression, columns, registry=registry, default_timezone=default_timezone
    )


def _find_single_leaf_expression(node: Optional[Node]) -> Optional[Expression]:
    if node is None:
        return None
    if getattr(node, "negated", False):
        return None
    if node.expression is not None:
        return node.expression
    if node.left is not None and node.right is None:
        return _find_single_leaf_expression(node.left)
    if node.right is not None and node.left is None:
        return _find_single_leaf_expression(node.right)
    return None


def _walk_where(
    root: Node,
    columns: Mapping[str, Column],
    registry: Optional[TransformerRegistry] = None,
    default_timezone: str = "UTC",
    options: Optional[GeneratorOptions] = None,
) -> Tuple[str, str]:
    """Recursive WHERE-tree walker returning ``(sql_text, effective_op)``.

    ``effective_op`` is ``""`` for leaves and NOT-wrapped subtrees (atoms);
    otherwise it is the node's bool operator, or the propagated child op in
    a degenerate single-branch wrapper.
    """
    opts = (
        options
        if options is not None
        else GeneratorOptions(default_timezone=default_timezone)
    )
    left_text = ""
    left_op = ""
    right_text = ""
    right_op = ""
    text = ""
    effective_op = ""
    is_negated = getattr(root, "negated", False)

    if root.expression is not None:
        if is_negated and root.expression.operator == Operator.TRUTHY.value:
            text = _falsy_expression_to_sql_where(
                expression=root.expression, columns=columns
            )
            is_negated = False
        else:
            text = _expression_to_sql_where(
                expression=root.expression,
                columns=columns,
                registry=registry,
                default_timezone=opts.default_timezone,
            )
    elif (
        is_negated
        and root.expression is None
        and not (root.left is not None and root.right is not None)
    ):
        child = root.left if root.left is not None else root.right
        leaf_expr = _find_single_leaf_expression(child)
        if leaf_expr is not None and leaf_expr.operator == Operator.TRUTHY.value:
            return (
                _falsy_expression_to_sql_where(expression=leaf_expr, columns=columns),
                "",
            )

    if root.left is not None:
        left_text, left_op = _walk_where(
            root=root.left,
            columns=columns,
            registry=registry,
            default_timezone=opts.default_timezone,
            options=opts,
        )

    if root.right is not None:
        right_text, right_op = _walk_where(
            root=root.right,
            columns=columns,
            registry=registry,
            default_timezone=opts.default_timezone,
            options=opts,
        )

    if left_text and right_text:
        validate_bool_operator(root.bool_operator)
        parent_op = root.bool_operator
        indent_unit = opts.indent_unit()
        left_sql = wrap_child(
            left_text, left_op, parent_op, format=opts.format, indent_unit=indent_unit
        )
        right_sql = wrap_child(
            right_text, right_op, parent_op, format=opts.format, indent_unit=indent_unit
        )
        sql_bool_op = BOOL_OP_TO_SQL[parent_op]
        if opts.format and (
            "\n" in left_sql or "\n" in right_sql or left_op or right_op
        ):
            text = f"{left_sql}\n{sql_bool_op} {right_sql}"
        else:
            text = f"{left_sql} {sql_bool_op} {right_sql}"
        effective_op = parent_op
    elif left_text:
        text, effective_op = left_text, left_op
    elif right_text:
        text, effective_op = right_text, right_op

    if is_negated and text:
        if opts.format and "\n" in text:
            indent_unit = opts.indent_unit()
            reindented = text.replace("\n", "\n" + indent_unit)
            text = f"NOT (\n{indent_unit}{reindented}\n)"
        else:
            text = f"NOT ({text})"
        effective_op = ""

    return text, effective_op


def to_sql_where(
    root: Node,
    columns: Mapping[str, Column],
    registry: Optional[TransformerRegistry] = None,
    default_timezone: str = "UTC",
) -> str:
    """Returns PostgreSQL WHERE clause for given tree and columns."""
    return to_sql_where_with_options(
        root,
        columns,
        GeneratorOptions(default_timezone=default_timezone),
        registry=registry,
    )


def to_sql_where_with_options(
    root: Node,
    columns: Mapping[str, Column],
    options: GeneratorOptions,
    *,
    registry: Optional[TransformerRegistry] = None,
) -> str:
    """Returns PostgreSQL WHERE clause honoring ``options`` (formatting + tz)."""
    # The walk gets the expanded map, so that the expansion occurs one time
    # for the tree and not one time for each expression.
    columns = expand_columns(columns)
    TransformerBudget("postgresql", registry).add_tree(root, columns)
    text, _ = _walk_where(
        root,
        columns,
        registry=registry,
        default_timezone=options.default_timezone,
        options=options,
    )
    return text


# SELECT clause generation


@dataclass
class SelectColumn:
    key: Key
    alias: str
    column: Column
    sql_expr: str


@dataclass
class SelectResult:
    columns: List[SelectColumn] = field(default_factory=list)
    sql: str = ""


def _to_key_transformers(ts: List[Dict[str, Any]]) -> List[KeyTransformer]:
    """Convert columns-parser transformer dicts into Key-dataclass KeyTransformer
    instances. Ranges are zero-valued; downstream consumers read only ``name``
    and ``arguments``. Arguments are copied (not aliased) so downstream
    mutation cannot leak back into the source ParsedColumn.
    """
    return [
        KeyTransformer(
            name=t["name"],
            arguments=list(t["arguments"]),
            range=Range(0, 0),
            name_range=Range(0, 0),
            argument_ranges=[],
        )
        for t in ts
    ]


def _resolve_column(
    key: Key, columns: Mapping[str, Column]
) -> Tuple[Column, List[str], List[bool]]:
    segments = key.segments
    for i in range(longest_prefix(segments, columns), 0, -1):
        candidate_key = ".".join(segments[:i])
        if candidate_key not in columns:
            continue
        column = columns[candidate_key]
        if has_children(column):
            raise group_column_error(segments, i, column)
        return column, segments[i:], key.quoted_segments[i:]
    raise FlyqlError(f"unknown column: {key.raw}")


def _check_value_columns(expression: Expression, columns: Mapping[str, Column]) -> None:
    """Raise for a column on the value side that ``columns`` does not have.
    Without this check the name becomes a string in the SQL."""
    for name in value_column_names(expression):
        try:
            key = parse_key(name)
        except FlyqlError as err:
            raise FlyqlError(f"unknown column: {name}") from err
        if key.transformers:
            raise FlyqlError(f"unknown column: {name}")
        column, path, path_quoted = _resolve_column(key, columns)
        _build_select_expr(get_identifier(column), column, path, path_quoted)


def _resolve_rhs_column_ref(value: str, columns: Mapping[str, Column]) -> Optional[str]:
    try:
        key = parse_key(value)
    except Exception:
        return None
    try:
        column, path, path_quoted = _resolve_column(key, columns)
    except FlyqlError:
        return None
    return _build_select_expr(get_identifier(column), column, path, path_quoted)


def _build_select_expr(
    identifier: str, column: Column, path: List[str], path_quoted: List[bool]
) -> str:
    if not path:
        return identifier

    if (column.flyql_type == Type.JSON) or column.flyql_type == Type.JSONString:
        cast_identifier = (
            f"({identifier}::jsonb)"
            if column.flyql_type == Type.JSONString
            else identifier
        )
        for i, part in enumerate(path):
            validate_json_path_part(
                part, path_quoted[i] if i < len(path_quoted) else False
            )
        return _build_jsonb_path_raw(cast_identifier, path, path_quoted)

    if column.flyql_type == Type.Map:
        map_key = ".".join(path)
        escaped_key = escape_param(map_key)
        return f"{identifier}->{escaped_key}"

    if column.flyql_type == Type.Array:
        index_str = ".".join(path)
        try:
            index = parse_array_index(index_str)
        except ValueError as err:
            raise FlyqlError(
                f"invalid array index, expected number: {index_str}"
            ) from err
        return f"{identifier}[{index + 1}]"

    raise FlyqlError(f"path access on non-composite column type: {column.name}")


def to_sql_select(
    text: str,
    columns: Mapping[str, Column],
    registry: Optional[TransformerRegistry] = None,
) -> SelectResult:
    """Generate a PostgreSQL SELECT clause from a column expression string."""
    return to_sql_select_with_options(
        text, columns, GeneratorOptions(), registry=registry
    )


def to_sql_select_with_options(
    text: str,
    columns: Mapping[str, Column],
    options: GeneratorOptions,
    *,
    registry: Optional[TransformerRegistry] = None,
) -> SelectResult:
    """Generate a PostgreSQL SELECT clause honoring ``options`` (formatting)."""
    columns = expand_columns(columns)
    parsed_cols = parse_columns(
        text, capabilities={"transformers": True, "renderers": True}
    )
    select_columns: List[SelectColumn] = []
    exprs: List[str] = []
    budget = TransformerBudget("postgresql", registry)

    for parsed in parsed_cols:
        key = parse_key(parsed.name, 0)
        key.transformers = _to_key_transformers(parsed.transformers)
        column, path, path_quoted = _resolve_column(key, columns)

        identifier = get_identifier(column)
        sql_expr = _build_select_expr(identifier, column, path, path_quoted)
        if key.transformers:
            validate_transformer_chain(key.transformers, registry=registry)
            if path and (
                (column.flyql_type == Type.JSON) or column.flyql_type == Type.JSONString
            ):
                sql_expr = f"({sql_expr})::text"
            budget.add(len(sql_expr), key.transformers)
            sql_expr = apply_transformer_sql(
                sql_expr, key.transformers, "postgresql", registry=registry
            )

        alias = parsed.alias or ""
        if alias:
            sql_expr = f"{sql_expr} AS {escape_identifier(alias)}"
        elif path:
            # The name has no transformer part, so a "|" here is in a
            # quoted segment and belongs to the name.
            alias = key.raw
            sql_expr = f"{sql_expr} AS {escape_identifier(alias)}"

        select_columns.append(
            SelectColumn(key=key, alias=alias, column=column, sql_expr=sql_expr)
        )
        exprs.append(sql_expr)

    if options.format and exprs:
        indent = options.indent_unit()
        sql = exprs[0] + "".join(",\n" + indent + e for e in exprs[1:])
    else:
        sql = ", ".join(exprs)

    return SelectResult(columns=select_columns, sql=sql)
