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
from flyql.generators._array_index import parse_array_index
from flyql.generators.clickhouse.column import Column
from flyql.generators.clickhouse.helpers import (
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

BOOL_OP_TO_SQL = {"and": "AND", "or": "OR"}


@dataclass
class GeneratorOptions:
    default_timezone: str = "UTC"
    format: bool = False
    indent_char: str = " "
    indent_count: int = 2

    def indent_unit(self) -> str:
        return self.indent_char * max(self.indent_count, 0)


OPERATOR_TO_CLICKHOUSE_FUNC = {
    Operator.EQUALS.value: "equals",
    Operator.NOT_EQUALS.value: "notEquals",
    Operator.REGEX.value: "match",
    Operator.NOT_REGEX.value: "match",
    Operator.GREATER_THAN.value: "greater",
    Operator.LOWER_THAN.value: "less",
    Operator.GREATER_OR_EQUALS_THAN.value: "greaterOrEquals",
    Operator.LOWER_OR_EQUALS_THAN.value: "lessOrEquals",
}


def get_identifier(column: Column) -> str:
    if column.raw_identifier:
        return column.raw_identifier
    return column.name


def _quote_alias(alias: str) -> str:
    # ClickHouse reads backslash escapes in a backtick identifier, so a
    # backslash before the closing backtick would keep the identifier open.
    # Double the backslash first, then the backtick.
    escaped = alias.replace("\\", "\\\\").replace("`", "``")
    return f"`{escaped}`"


JSON_KEY_PATTERN = re.compile(r"^[a-zA-Z_][.a-zA-Z0-9_-]*$")

ESCAPE_CHARS_MAP = {
    "\b": "\\b",
    "\f": "\\f",
    "\r": "\\r",
    "\n": "\\n",
    "\t": "\\t",
    "\0": "\\0",
    "\a": "\\a",
    "\v": "\\v",
    "\\": "\\\\",
    "'": "\\'",
}


def validate_json_path_part(part: str) -> None:
    if not part:
        raise FlyqlError("invalid JSON path part")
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
        return f"'{''.join(ESCAPE_CHARS_MAP.get(c, c) for c in item)}'"
    elif isinstance(item, bool):
        return str(item).lower()
    elif isinstance(item, float):
        if not math.isfinite(item):
            raise FlyqlError(f"unsupported numeric value for escape_param: {item}")
        return str(int(item)) if item == int(item) else str(item)
    elif isinstance(item, int):
        return str(item)
    else:
        raise FlyqlError(f"unsupported type for escape_param: {type(item).__name__}")


_DATETIME_TYPE_RE = re.compile(
    r"\s*(?:(?:nullable|lowcardinality)\s*\(\s*)*"
    r"(?:datetime|datetime32|datetime64|timestamp)\s*(?:[()]|$)",
    re.IGNORECASE,
)
_DATETIME_WITH_ZONE_RE = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}[T ][0-9]{2}:[0-9]{2}:[0-9]{2}"
    r"(?:\.([0-9]{1,9}))?(?:Z|[+-][0-9]{2}:?[0-9]{2})"
)


def _zoned_datetime_scale(
    value: Any, expression: Expression, column: Column
) -> Optional[int]:
    """The number of fraction digits of a text with ``Z`` or an offset that is
    compared with a DateTime column. None for all other values."""
    if (
        not isinstance(value, str)
        or expression.key.is_segmented
        or expression.key.transformers
        or not _DATETIME_TYPE_RE.match(column.raw_type)
    ):
        return None
    match = _DATETIME_WITH_ZONE_RE.fullmatch(value)
    return len((match[1] or "").rstrip("0")) if match else None


def _escape_value_for_column(value: Any, expression: Expression, column: Column) -> str:
    """The SQL of a value to compare with a column. ClickHouse does not read
    ``Z`` or an offset in a text for a DateTime column, so such a text needs a
    function."""
    escaped = escape_param(value)
    scale = _zoned_datetime_scale(value, expression, column)
    if scale is None:
        return escaped
    return f"parseDateTime64BestEffort({escaped}, {scale})"


def is_number(value: Any) -> bool:
    try:
        float(value)
    except (ValueError, TypeError):
        try:
            int(value)
        except (ValueError, TypeError):
            return False
        else:
            return True
    else:
        return True


def truthy_expression_to_sql_where(
    expression: Expression, columns: Mapping[str, Column]
) -> str:
    """Generate SQL for truthy check (non-falsy value).

    Type-aware truthy checks:
    - String: column IS NOT NULL AND column != ''
    - Int/Float: column IS NOT NULL AND column != 0
    - Bool: column (ClickHouse supports boolean expressions directly)
    - Date: column IS NOT NULL
    """
    column_name = expression.key.segments[0]
    if column_name not in columns:
        raise FlyqlError(f"unknown column: {column_name}")

    column = columns[column_name]

    col_id = get_identifier(column)

    # The transformer chain sets the type of the value. With no transformer,
    # out_type is None and the nested value is tested as a string.
    out_type = get_transformer_output_type(expression.key.transformers)

    if expression.key.is_segmented:
        if column.flyql_type == Type.JSONString:
            json_path = expression.key.segments[1:]
            json_path_str = ", ".join([escape_param(x) for x in json_path])
            leaf_expr = _json_string_leaf(
                col_id, json_path_str, expression.key.transformers
            )
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            return (
                f"(JSONHas({col_id}, {json_path_str}) AND "
                f"{truthy_value_sql(leaf_expr, out_type)})"
            )
        elif column.flyql_type == Type.JSON:
            json_path = expression.key.segments[1:]
            for part in json_path:
                validate_json_path_part(part)
            json_path_str = ".".join(f"`{part}`" for part in json_path)
            leaf_expr = _json_type_leaf(
                f"{col_id}.{json_path_str}", expression.key.transformers
            )
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
                return truthy_sql(leaf_expr, out_type)
            return f"({leaf_expr} IS NOT NULL)"
        elif column.flyql_type == Type.Map:
            map_key = ".".join(expression.key.segments[1:])
            escaped_map_key = escape_param(map_key)
            leaf_expr = f"{col_id}[{escaped_map_key}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            return (
                f"(mapContains({col_id}, {escaped_map_key}) AND "
                f"{truthy_value_sql(leaf_expr, out_type)})"
            )
        elif column.flyql_type == Type.Array:
            array_index_str = ".".join(expression.key.segments[1:])
            try:
                array_index = parse_array_index(array_index_str)
            except Exception as err:
                raise FlyqlError(
                    f"invalid array index, expected number: {array_index_str}"
                ) from err
            sql_index = array_index + 1
            leaf_expr = f"{col_id}[{sql_index}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            return (
                f"(length({col_id}) >= {sql_index} AND "
                f"{truthy_value_sql(leaf_expr, out_type)})"
            )
        else:
            raise FlyqlError("path search for unsupported column type")
    else:
        if expression.key.transformers:
            col_ref = apply_transformer_sql(
                col_id, expression.key.transformers, "clickhouse"
            )
            return truthy_sql(col_ref, out_type)
        elif column.flyql_type == Type.JSONString:
            return (
                f"({col_id} IS NOT NULL AND {col_id} != '' AND "
                f"JSONLength({col_id}) > 0)"
            )
        elif column.flyql_type == Type.Bool:
            return col_id
        elif column.flyql_type == Type.String:
            return f"({col_id} IS NOT NULL AND {col_id} != '')"
        elif column.flyql_type in (Type.Int, Type.Float):
            return f"({col_id} IS NOT NULL AND {col_id} != 0)"
        elif column.flyql_type == Type.Date:
            return f"({col_id} IS NOT NULL)"
        else:
            return f"({col_id} IS NOT NULL)"


def falsy_expression_to_sql_where(
    expression: Expression, columns: Mapping[str, Column]
) -> str:
    """Generate SQL for a falsy check (the negation of a truthy check)."""
    return _falsy_expression_to_sql_where(expression, expand_columns(columns))


def _falsy_expression_to_sql_where(
    expression: Expression, columns: Mapping[str, Column]
) -> str:
    """Generate SQL for falsy check (null or falsy value).

    Type-aware falsy checks (negation of truthy):
    - String: column IS NULL OR column = ''
    - Int/Float: column IS NULL OR column = 0
    - Bool: NOT column (handles NULL correctly in ClickHouse)
    - Date: column IS NULL
    """
    # The tree walk calls this function directly for `not <truthy>`, so the
    # key is not resolved yet. `columns` must come from expand_columns.
    expression = resolve_nested_key(expression, columns)
    column_name = expression.key.segments[0]
    if column_name not in columns:
        raise FlyqlError(f"unknown column: {column_name}")

    column = columns[column_name]

    col_id = get_identifier(column)

    out_type = get_transformer_output_type(expression.key.transformers)

    if expression.key.is_segmented:
        if column.flyql_type == Type.JSONString:
            json_path = expression.key.segments[1:]
            json_path_str = ", ".join([escape_param(x) for x in json_path])
            leaf_expr = _json_string_leaf(
                col_id, json_path_str, expression.key.transformers
            )
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            return (
                f"(NOT JSONHas({col_id}, {json_path_str}) OR "
                f"{falsy_chain_value_sql(leaf_expr, expression.key.transformers)})"
            )
        elif column.flyql_type == Type.JSON:
            json_path = expression.key.segments[1:]
            for part in json_path:
                validate_json_path_part(part)
            json_path_str = ".".join(f"`{part}`" for part in json_path)
            leaf_expr = _json_type_leaf(
                f"{col_id}.{json_path_str}", expression.key.transformers
            )
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
                return falsy_sql(leaf_expr, out_type)
            return f"({leaf_expr} IS NULL)"
        elif column.flyql_type == Type.Map:
            map_key = ".".join(expression.key.segments[1:])
            escaped_map_key = escape_param(map_key)
            leaf_expr = f"{col_id}[{escaped_map_key}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            return (
                f"(NOT mapContains({col_id}, {escaped_map_key}) OR "
                f"{falsy_chain_value_sql(leaf_expr, expression.key.transformers)})"
            )
        elif column.flyql_type == Type.Array:
            array_index_str = ".".join(expression.key.segments[1:])
            try:
                array_index = parse_array_index(array_index_str)
            except Exception as err:
                raise FlyqlError(
                    f"invalid array index, expected number: {array_index_str}"
                ) from err
            sql_index = array_index + 1
            leaf_expr = f"{col_id}[{sql_index}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            return (
                f"(length({col_id}) < {sql_index} OR "
                f"{falsy_chain_value_sql(leaf_expr, expression.key.transformers)})"
            )
        else:
            raise FlyqlError("path search for unsupported column type")
    else:
        if expression.key.transformers:
            col_ref = apply_transformer_sql(
                col_id, expression.key.transformers, "clickhouse"
            )
            return falsy_sql(col_ref, out_type)
        elif column.flyql_type == Type.JSONString:
            return (
                f"({col_id} IS NULL OR {col_id} = '' OR " f"JSONLength({col_id}) = 0)"
            )
        elif column.flyql_type == Type.Bool:
            return f"NOT {col_id}"
        elif column.flyql_type == Type.String:
            return f"({col_id} IS NULL OR {col_id} = '')"
        elif column.flyql_type in (Type.Int, Type.Float):
            return f"({col_id} IS NULL OR {col_id} = 0)"
        elif column.flyql_type == Type.Date:
            return f"({col_id} IS NULL)"
        else:
            return f"({col_id} IS NULL)"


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
    column_name = expression.key.segments[0]
    if column_name not in columns:
        raise FlyqlError(f"unknown column: {column_name}")

    column = columns[column_name]
    is_not_in = expression.operator == Operator.NOT_IN.value

    if not expression.values:
        return "1" if is_not_in else "0"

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
        values_parts.append(
            rhs_ref
            if rhs_ref is not None
            else _escape_value_for_column(v, expression, column)
        )
    values_sql = ", ".join(values_parts)
    sql_op = "NOT IN" if is_not_in else "IN"

    col_id = get_identifier(column)

    if expression.key.is_segmented:
        if column.flyql_type == Type.JSON:
            json_path = expression.key.segments[1:]
            for part in json_path:
                validate_json_path_part(part)
            path_parts = ".".join(f"`{part}`" for part in json_path)
            path_access = f"{col_id}.{path_parts}"
            leaf_expr = f"toString({path_access})"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            text = f"{leaf_expr} {sql_op} ({values_sql})"
            if is_not_in:
                text = f"({path_access} IS NOT NULL AND {text})"
            return text
        elif column.flyql_type == Type.JSONString:
            json_path = expression.key.segments[1:]
            json_path_str = ", ".join([escape_param(x) for x in json_path])
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    _json_string_leaf(
                        col_id, json_path_str, expression.key.transformers
                    ),
                    expression.key.transformers,
                    "clickhouse",
                )
                text = f"{leaf_expr} {sql_op} ({values_sql})"
                if is_not_in:
                    text = f"(JSONHas({col_id}, {json_path_str}) AND {text})"
                return text
            multi_if = [
                f"JSONType({col_id}, {json_path_str}) = 'String', JSONExtractString({col_id}, {json_path_str}) IN ({values_sql})"  # pylint: disable=line-too-long
            ]
            values_are_numeric = expression.values_types is not None and all(
                vt in (LiteralKind.INTEGER, LiteralKind.BIGINT, LiteralKind.FLOAT)
                for vt in expression.values_types
            )
            if values_are_numeric:
                multi_if.extend(
                    [
                        f"JSONType({col_id}, {json_path_str}) = 'Int64', JSONExtractInt({col_id}, {json_path_str}) IN ({values_sql})",  # pylint: disable=line-too-long
                        f"JSONType({col_id}, {json_path_str}) = 'Double', JSONExtractFloat({col_id}, {json_path_str}) IN ({values_sql})",  # pylint: disable=line-too-long
                        f"JSONType({col_id}, {json_path_str}) = 'Bool', JSONExtractBool({col_id}, {json_path_str}) IN ({values_sql})",  # pylint: disable=line-too-long
                    ]
                )
            fallback = "1" if is_not_in else "0"
            multi_if.append(fallback)
            multi_if_str = ",".join(multi_if)
            not_prefix = "NOT " if is_not_in else ""
            text = f"{not_prefix}multiIf({multi_if_str})"
            if is_not_in:
                text = f"(JSONHas({col_id}, {json_path_str}) AND {text})"
            return text
        elif column.flyql_type == Type.Map:
            map_key = ".".join(expression.key.segments[1:])
            escaped_map_key = escape_param(map_key)
            leaf_expr = f"{col_id}[{escaped_map_key}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            result = f"{leaf_expr} {sql_op} ({values_sql})"
            if is_not_in:
                result = f"(mapContains({col_id}, {escaped_map_key}) AND {result})"
            return result
        elif column.flyql_type == Type.Array:
            array_index_str = ".".join(expression.key.segments[1:])
            try:
                array_index = parse_array_index(array_index_str)
            except Exception as err:
                raise FlyqlError(
                    f"invalid array index, expected number: {array_index_str}"
                ) from err
            sql_index = array_index + 1
            leaf_expr = f"{col_id}[{sql_index}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            result = f"{leaf_expr} {sql_op} ({values_sql})"
            if is_not_in:
                result = f"(length({col_id}) >= {sql_index} AND {result})"
            return result
        else:
            raise FlyqlError("path search for unsupported column type")
    else:
        col_ref = col_id
        if expression.key.transformers:
            col_ref = apply_transformer_sql(
                col_ref, expression.key.transformers, "clickhouse"
            )
        # `DateTime IN (...)` does not accept a value with a fraction.
        scale = max(
            _zoned_datetime_scale(v, expression, column) or 0 for v in expression.values
        )
        if scale > 0 and "datetime64" not in column.raw_type.lower():
            col_ref = f"toDateTime64({col_ref}, {scale})"
        return f"{col_ref} {sql_op} ({values_sql})"


def has_expression_to_sql_where(
    expression: Expression, columns: Mapping[str, Column]
) -> str:
    column_name = expression.key.segments[0]
    if column_name not in columns:
        raise FlyqlError(f"unknown column: {column_name}")

    column = columns[column_name]
    is_not_has = expression.operator == Operator.NOT_HAS.value
    rhs_ref = None
    if expression.value_type == LiteralKind.COLUMN:
        rhs_ref = _resolve_rhs_column_ref(str(expression.value), columns)
    value = rhs_ref if rhs_ref is not None else escape_param(expression.value)

    col_id = get_identifier(column)

    if expression.key.is_segmented:
        if column.flyql_type == Type.JSON:
            json_path = expression.key.segments[1:]
            for part in json_path:
                validate_json_path_part(part)
            path_parts = ".".join(f"`{part}`" for part in json_path)
            path_access = f"{col_id}.{path_parts}"
            leaf_expr = f"toString({path_access})"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            if is_not_has:
                return (
                    f"({path_access} IS NOT NULL AND "
                    f"position({leaf_expr}, {value}) = 0)"
                )
            return f"position({leaf_expr}, {value}) > 0"
        elif column.flyql_type == Type.JSONString:
            json_path = expression.key.segments[1:]
            json_path_str = ", ".join(escape_param(x) for x in json_path)
            leaf_expr = _json_string_leaf(
                col_id, json_path_str, expression.key.transformers
            )
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            if is_not_has:
                return (
                    f"(JSONHas({col_id}, {json_path_str}) AND "
                    f"position({leaf_expr}, {value}) = 0)"
                )
            return f"position({leaf_expr}, {value}) > 0"
        elif column.flyql_type == Type.Map:
            map_key = ".".join(expression.key.segments[1:])
            escaped_map_key = escape_param(map_key)
            leaf_expr = f"{col_id}[{escaped_map_key}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            if is_not_has:
                return f"(mapContains({col_id}, {escaped_map_key}) AND position({leaf_expr}, {value}) = 0)"
            return f"position({leaf_expr}, {value}) > 0"
        elif column.flyql_type == Type.Array:
            array_index_str = ".".join(expression.key.segments[1:])
            try:
                array_index = parse_array_index(array_index_str)
            except Exception as err:
                raise FlyqlError(
                    f"invalid array index, expected number: {array_index_str}"
                ) from err
            sql_index = array_index + 1
            leaf_expr = f"{col_id}[{sql_index}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            if is_not_has:
                return f"(length({col_id}) >= {sql_index} AND position({leaf_expr}, {value}) = 0)"
            return f"position({leaf_expr}, {value}) > 0"
        else:
            raise FlyqlError("path search for unsupported column type")

    col_ref = col_id
    is_array_result = column.flyql_type == Type.Array
    if expression.key.transformers:
        col_ref = apply_transformer_sql(
            col_ref, expression.key.transformers, "clickhouse"
        )
        out_type = get_transformer_output_type(expression.key.transformers)
        if out_type and out_type.value == "array":
            is_array_result = True

    if is_array_result:
        if is_not_has:
            return f"NOT has({col_ref}, {value})"
        return f"has({col_ref}, {value})"
    elif column.flyql_type == Type.Map:
        if is_not_has:
            return f"NOT mapContains({col_ref}, {value})"
        return f"mapContains({col_ref}, {value})"
    elif column.flyql_type == Type.JSON:
        if is_not_has:
            return f"({col_ref} IS NOT NULL AND NOT JSONHas(toJSONString({col_ref}), {value}))"
        return f"JSONHas(toJSONString({col_ref}), {value})"
    elif column.flyql_type == Type.JSONString:
        if is_not_has:
            return f"({col_ref} IS NOT NULL AND NOT JSONHas({col_ref}, {value}))"
        return f"JSONHas({col_ref}, {value})"
    elif column.flyql_type == Type.String:
        if is_not_has:
            return f"({col_ref} IS NULL OR position({col_ref}, {value}) = 0)"
        return f"position({col_ref}, {value}) > 0"
    else:
        raise FlyqlError(
            f"has operator is not supported for column type: {column.flyql_type}"
        )


_LIKE_OP_TO_SQL = {
    Operator.LIKE.value: "LIKE",
    Operator.NOT_LIKE.value: "NOT LIKE",
    Operator.ILIKE.value: "ILIKE",
    Operator.NOT_ILIKE.value: "NOT ILIKE",
}

_LIKE_OP_TO_FUNC = {
    Operator.LIKE.value: "like",
    Operator.NOT_LIKE.value: "notLike",
    Operator.ILIKE.value: "ilike",
    Operator.NOT_ILIKE.value: "notILike",
}


def _json_string_leaf(
    col_id: str, json_path_str: str, transformers: List[KeyTransformer]
) -> str:
    """Return the SQL that reads a value from a JSON text column.
    JSONExtractString gives '' for a JSON number. When the first transformer
    accepts any input (a cast), the leaf also reads the raw text of a value
    that is not a string, so that a JSON number can be cast."""
    text = f"JSONExtractString({col_id}, {json_path_str})"
    if get_transformer_input_type(transformers) is not Type.Any:
        return text
    return (
        f"if(JSONType({col_id}, {json_path_str}) = 'String', {text}, "
        f"JSONExtractRaw({col_id}, {json_path_str}))"
    )


def _json_type_leaf(path_access: str, transformers: List[KeyTransformer]) -> str:
    """Return the SQL that reads a path of a JSON column for a transformer
    chain. A cast of the dynamic value of the path would also convert a
    boolean, so when the first transformer accepts any input (a cast), the
    leaf is the text of the value."""
    if get_transformer_input_type(transformers) is not Type.Any:
        return path_access
    return f"toString({path_access})"


def like_expression_to_sql_where(
    expression: Expression,
    columns: Mapping[str, Column],
    registry: Optional[TransformerRegistry] = None,
) -> str:
    column_name = expression.key.segments[0]
    if column_name not in columns:
        raise FlyqlError(f"unknown column: {column_name}")

    column = columns[column_name]
    sql_op = _LIKE_OP_TO_SQL[expression.operator]
    func_name = _LIKE_OP_TO_FUNC[expression.operator]

    rhs_ref = None
    if expression.value_type == LiteralKind.COLUMN:
        rhs_ref = _resolve_rhs_column_ref(str(expression.value), columns)
    value = rhs_ref if rhs_ref is not None else _escape_like_param(expression.value)

    col_id = get_identifier(column)

    is_negated_like = expression.operator in (
        Operator.NOT_LIKE.value,
        Operator.NOT_ILIKE.value,
    )
    if expression.key.is_segmented:
        if column.flyql_type == Type.JSONString:
            json_path = expression.key.segments[1:]
            json_path_str = ", ".join(escape_param(x) for x in json_path)
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    _json_string_leaf(
                        col_id, json_path_str, expression.key.transformers
                    ),
                    expression.key.transformers,
                    "clickhouse",
                )
                text = f"{func_name}({leaf_expr}, {value})"
            else:
                text = (
                    f"multiIf("
                    f"JSONType({col_id}, {json_path_str}) = 'String', "
                    f"{func_name}(JSONExtractString({col_id}, {json_path_str}), {value}),"
                    f"0)"
                )
            if is_negated_like:
                text = f"(JSONHas({col_id}, {json_path_str}) AND {text})"
            return text
        elif column.flyql_type == Type.JSON:
            json_path = expression.key.segments[1:]
            for part in json_path:
                validate_json_path_part(part)
            json_path_str = ".".join(f"`{part}`" for part in json_path)
            leaf_expr = _json_type_leaf(
                f"{col_id}.{json_path_str}", expression.key.transformers
            )
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            return f"{leaf_expr} {sql_op} {value}"
        elif column.flyql_type == Type.Map:
            map_key = ".".join(expression.key.segments[1:])
            escaped_map_key = escape_param(map_key)
            leaf_expr = f"{col_id}[{escaped_map_key}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            result = f"{func_name}({leaf_expr}, {value})"
            if is_negated_like:
                result = f"(mapContains({col_id}, {escaped_map_key}) AND {result})"
            return result
        elif column.flyql_type == Type.Array:
            array_index_str = ".".join(expression.key.segments[1:])
            try:
                array_index = parse_array_index(array_index_str)
            except Exception as err:
                raise FlyqlError(
                    f"invalid array index, expected number: {array_index_str}"
                ) from err
            sql_index = array_index + 1
            leaf_expr = f"{col_id}[{sql_index}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            result = f"{func_name}({leaf_expr}, {value})"
            if is_negated_like:
                result = f"(length({col_id}) >= {sql_index} AND {result})"
            return result
        else:
            raise FlyqlError("path search for unsupported column type")

    if rhs_ref is not None:
        col_ref = col_id
        if expression.key.transformers:
            validate_transformer_chain(expression.key.transformers, registry=registry)
            col_ref = apply_transformer_sql(
                col_ref,
                expression.key.transformers,
                "clickhouse",
                registry=registry,
            )
        return f"{col_ref} {sql_op} {rhs_ref}"

    if column.flyql_type is not None and not expression.key.transformers:
        validate_operation(expression.value, column.flyql_type, expression.operator)

    col_ref = col_id
    if expression.key.transformers:
        validate_transformer_chain(expression.key.transformers, registry=registry)
        col_ref = apply_transformer_sql(
            col_ref,
            expression.key.transformers,
            "clickhouse",
            registry=registry,
        )

    return f"{col_ref} {sql_op} {value}"


_DURATION_UNIT_TO_CLICKHOUSE = {
    "s": "SECOND",
    "m": "MINUTE",
    "h": "HOUR",
    "d": "DAY",
}


def _function_call_to_sql(fc: FunctionCall, default_tz: str) -> str:
    def resolve_tz(explicit: str) -> str:
        if explicit:
            return explicit
        if default_tz:
            return default_tz
        return "UTC"

    if fc.name == "ago":
        parts: list[str] = []
        # The objects can change after their construction.
        validate_durations(fc.duration_args)
        for d in fc.duration_args:
            val = d.value
            unit = d.unit
            if unit == "w":
                val = val * 7
                unit = "d"
            ch_unit = _DURATION_UNIT_TO_CLICKHOUSE.get(unit)
            if ch_unit is None:
                raise FlyqlError(f"unsupported duration unit: {unit}")
            parts.append(f"INTERVAL {val} {ch_unit}")
        return "(now() - " + " - ".join(parts) + ")"

    if fc.name == "now":
        return "now()"

    if fc.name == "today":
        tz = resolve_tz(fc.timezone)
        return f"toDate(toTimezone(now(), {escape_param(tz)}))"

    if fc.name == "startOf":
        tz = resolve_tz(fc.timezone)
        escaped_tz = escape_param(tz)
        if fc.unit == "day":
            return f"toStartOfDay(toTimezone(now(), {escaped_tz}))"
        if fc.unit == "week":
            return f"toStartOfWeek(toTimezone(now(), {escaped_tz}), 1)"
        if fc.unit == "month":
            return f"toStartOfMonth(toTimezone(now(), {escaped_tz}))"
        raise FlyqlError(f"unsupported startOf unit: {fc.unit}")

    raise FlyqlError(f"unsupported function: {fc.name}")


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
        return "1" if expression.value else "0"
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

    if expression.operator in (
        Operator.LIKE.value,
        Operator.NOT_LIKE.value,
        Operator.ILIKE.value,
        Operator.NOT_ILIKE.value,
    ):
        return like_expression_to_sql_where(expression, columns, registry=registry)

    if expression.value_type == LiteralKind.FUNCTION:
        if expression.key.is_segmented:
            raise FlyqlError("temporal functions are not supported with segmented keys")
        fc = expression.value
        if not isinstance(fc, FunctionCall):
            raise FlyqlError("expected FunctionCall value for function type")
        column_name = expression.key.segments[0]
        if column_name not in columns:
            raise FlyqlError(f"unknown column: {column_name}")
        column = columns[column_name]
        if column.flyql_type and column.flyql_type != Type.Date:
            raise FlyqlError(
                f"temporal function '{fc.name}' is not valid for column "
                f"'{column_name}' of type '{column.flyql_type}'"
            )
        value = _function_call_to_sql(fc, default_timezone)
        col_ref = get_identifier(column)
        if expression.key.transformers:
            validate_transformer_chain(expression.key.transformers, registry=registry)
            col_ref = apply_transformer_sql(
                col_ref,
                expression.key.transformers,
                "clickhouse",
                registry=registry,
            )
        return f"{col_ref} {expression.operator} {value}"

    text = ""

    if expression.key.is_segmented:
        reverse_operator = ""
        if expression.operator == Operator.NOT_REGEX.value:
            reverse_operator = "NOT "
        func = OPERATOR_TO_CLICKHOUSE_FUNC[expression.operator]
        column_name = expression.key.segments[0]
        if column_name not in columns:
            raise FlyqlError(f"unknown column: {column_name}")
        column = columns[column_name]

        if column.flyql_type is not None and not expression.key.transformers:
            validate_operation(expression.value, column.flyql_type, expression.operator)

        col_id = get_identifier(column)

        if column.flyql_type == Type.JSONString:
            json_path = expression.key.segments[1:]
            json_path_str = ", ".join([escape_param(x) for x in json_path])

            if _is_null_comparison(expression):
                # JSONExtractString gives '' for a missing key and for a JSON
                # null, so the test uses the presence and the type of the
                # value. A transformer can also give null (a cast of a value
                # that is not a number), so its result is tested too.
                if expression.key.transformers:
                    leaf_expr = apply_transformer_sql(
                        _json_string_leaf(
                            col_id, json_path_str, expression.key.transformers
                        ),
                        expression.key.transformers,
                        "clickhouse",
                    )
                    if expression.operator == Operator.EQUALS.value:
                        return (
                            f"(NOT JSONHas({col_id}, {json_path_str}) OR "
                            f"JSONType({col_id}, {json_path_str}) = 'Null' OR "
                            f"{leaf_expr} IS NULL)"
                        )
                    return (
                        f"(JSONHas({col_id}, {json_path_str}) AND "
                        f"JSONType({col_id}, {json_path_str}) != 'Null' AND "
                        f"{leaf_expr} IS NOT NULL)"
                    )
                if expression.operator == Operator.EQUALS.value:
                    return (
                        f"(NOT JSONHas({col_id}, {json_path_str}) OR "
                        f"JSONType({col_id}, {json_path_str}) = 'Null')"
                    )
                return (
                    f"(JSONHas({col_id}, {json_path_str}) AND "
                    f"JSONType({col_id}, {json_path_str}) != 'Null')"
                )

            rhs_ref = None
            if expression.value_type == LiteralKind.COLUMN:
                rhs_ref = _resolve_rhs_column_ref(str(expression.value), columns)
            if rhs_ref is not None:
                leaf_expr = f"JSONExtractString({col_id}, {json_path_str})"
                if expression.key.transformers:
                    leaf_expr = apply_transformer_sql(
                        _json_string_leaf(
                            col_id, json_path_str, expression.key.transformers
                        ),
                        expression.key.transformers,
                        "clickhouse",
                    )
                text = f"{reverse_operator}{func}({leaf_expr}, {rhs_ref})"
            else:
                str_value = escape_param(expression.value)
                if expression.key.transformers:
                    # When transformers are present, extract the value as string and
                    # apply the transformer to the leaf, then compare as string.
                    leaf_expr = apply_transformer_sql(
                        _json_string_leaf(
                            col_id, json_path_str, expression.key.transformers
                        ),
                        expression.key.transformers,
                        "clickhouse",
                    )
                    text = f"{reverse_operator}{func}({leaf_expr}, {str_value})"
                else:
                    multi_if = [
                        f"JSONType({col_id}, {json_path_str}) = 'String', {func}(JSONExtractString({col_id}, {json_path_str}), {str_value})"  # pylint: disable=line-too-long
                    ]
                    if expression.value_type in (
                        LiteralKind.INTEGER,
                        LiteralKind.BIGINT,
                        LiteralKind.FLOAT,
                    ) and expression.operator not in [
                        Operator.REGEX.value,
                        Operator.NOT_REGEX.value,
                    ]:
                        multi_if.extend(
                            [
                                f"JSONType({col_id}, {json_path_str}) = 'Int64', {func}(JSONExtractInt({col_id}, {json_path_str}), {expression.value})",  # pylint: disable=line-too-long
                                f"JSONType({col_id}, {json_path_str}) = 'Double', {func}(JSONExtractFloat({col_id}, {json_path_str}), {expression.value})",  # pylint: disable=line-too-long
                                f"JSONType({col_id}, {json_path_str}) = 'Bool', {func}(JSONExtractBool({col_id}, {json_path_str}), {expression.value})",  # pylint: disable=line-too-long
                            ]
                        )
                    fallback = (
                        "1" if expression.operator == Operator.NOT_REGEX.value else "0"
                    )
                    multi_if.append(fallback)
                    multi_if_str = ",".join(multi_if)
                    text = f"{reverse_operator}multiIf({multi_if_str})"
            if expression.operator in (
                Operator.NOT_EQUALS.value,
                Operator.NOT_REGEX.value,
            ):
                text = f"(JSONHas({col_id}, {json_path_str}) AND {text})"
        elif column.flyql_type == Type.JSON:
            json_path = expression.key.segments[1:]
            for part in json_path:
                validate_json_path_part(part)
            json_path_str = ".".join(f"`{part}`" for part in json_path)
            rhs_ref = None
            if expression.value_type == LiteralKind.COLUMN:
                rhs_ref = _resolve_rhs_column_ref(str(expression.value), columns)
            value = rhs_ref if rhs_ref is not None else escape_param(expression.value)
            leaf_expr = _json_type_leaf(
                f"{col_id}.{json_path_str}", expression.key.transformers
            )
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            if _is_null_comparison(expression):
                text = (
                    f"{leaf_expr} IS NULL"
                    if expression.operator == Operator.EQUALS.value
                    else f"{leaf_expr} IS NOT NULL"
                )
            elif expression.operator == Operator.REGEX.value:
                text = f"match(toString({leaf_expr}), {value})"
            elif expression.operator == Operator.NOT_REGEX.value:
                text = f"({leaf_expr} IS NOT NULL AND NOT match(toString({leaf_expr}), {value}))"
            else:
                text = f"{leaf_expr} {expression.operator} {value}"
        elif column.flyql_type == Type.Map:
            map_key = ".".join(expression.key.segments[1:])
            escaped_map_key = escape_param(map_key)
            rhs_ref = None
            if expression.value_type == LiteralKind.COLUMN:
                rhs_ref = _resolve_rhs_column_ref(str(expression.value), columns)
            value = rhs_ref if rhs_ref is not None else escape_param(expression.value)
            leaf_expr = f"{col_id}[{escaped_map_key}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            if _is_null_comparison(expression):
                # A map lookup gives the default value for a missing key, so
                # the test also uses the presence of the key.
                if expression.operator == Operator.EQUALS.value:
                    return (
                        f"(NOT mapContains({col_id}, {escaped_map_key}) OR "
                        f"{leaf_expr} IS NULL)"
                    )
                return (
                    f"(mapContains({col_id}, {escaped_map_key}) AND "
                    f"{leaf_expr} IS NOT NULL)"
                )
            text = f"{reverse_operator}{func}({leaf_expr}, {value})"
            if expression.operator in (
                Operator.NOT_EQUALS.value,
                Operator.NOT_REGEX.value,
            ):
                text = f"(mapContains({col_id}, {escaped_map_key}) AND {text})"
        elif column.flyql_type == Type.Array:
            array_index_str = ".".join(expression.key.segments[1:])
            try:
                array_index = parse_array_index(array_index_str)
            except Exception as err:
                raise FlyqlError(
                    f"invalid array index, expected number: {array_index_str}"
                ) from err
            sql_index = array_index + 1
            rhs_ref = None
            if expression.value_type == LiteralKind.COLUMN:
                rhs_ref = _resolve_rhs_column_ref(str(expression.value), columns)
            value = rhs_ref if rhs_ref is not None else escape_param(expression.value)
            leaf_expr = f"{col_id}[{sql_index}]"
            if expression.key.transformers:
                leaf_expr = apply_transformer_sql(
                    leaf_expr, expression.key.transformers, "clickhouse"
                )
            if _is_null_comparison(expression):
                # An index after the end gives the default value, so the
                # test also uses the length of the array.
                if expression.operator == Operator.EQUALS.value:
                    return f"(length({col_id}) < {sql_index} OR {leaf_expr} IS NULL)"
                return f"(length({col_id}) >= {sql_index} AND {leaf_expr} IS NOT NULL)"
            text = f"{reverse_operator}{func}({leaf_expr}, {value})"
            if expression.operator in (
                Operator.NOT_EQUALS.value,
                Operator.NOT_REGEX.value,
            ):
                text = f"(length({col_id}) >= {sql_index} AND {text})"
        else:
            raise FlyqlError("path search for unsupported column type")

    else:
        column_name = expression.key.segments[0]
        if column_name not in columns:
            raise FlyqlError(f"unknown column: {column_name}")

        column = columns[column_name]

        rhs_ref = None
        if expression.value_type == LiteralKind.COLUMN:
            rhs_ref = _resolve_rhs_column_ref(str(expression.value), columns)

        if rhs_ref is not None:
            col_ref = get_identifier(column)
            if expression.key.transformers:
                validate_transformer_chain(
                    expression.key.transformers, registry=registry
                )
                col_ref = apply_transformer_sql(
                    col_ref,
                    expression.key.transformers,
                    "clickhouse",
                    registry=registry,
                )
            if expression.operator == Operator.REGEX.value:
                text = f"match({col_ref}, {rhs_ref})"
            elif expression.operator == Operator.NOT_REGEX.value:
                text = f"NOT match({col_ref}, {rhs_ref})"
            else:
                text = f"{col_ref} {expression.operator} {rhs_ref}"
        else:
            # The values allowlist constrains equality values only: patterns
            # (like/regex) and null presence predicates are not domain values.
            if (
                expression.operator
                in (Operator.EQUALS.value, Operator.NOT_EQUALS.value)
                and expression.value_type != LiteralKind.NULL
                and column.values
                and not is_allowed_value(expression.value, column.values)
            ):
                raise FlyqlError(f"unknown value: {expression.value}")

            if column.flyql_type is not None and not expression.key.transformers:
                validate_operation(
                    expression.value, column.flyql_type, expression.operator
                )

            col_ref = get_identifier(column)
            if expression.key.transformers:
                validate_transformer_chain(
                    expression.key.transformers, registry=registry
                )
                col_ref = apply_transformer_sql(
                    col_ref,
                    expression.key.transformers,
                    "clickhouse",
                    registry=registry,
                )

            if expression.operator == Operator.REGEX.value:
                value = escape_param(str(expression.value))
                text = f"match({col_ref}, {value})"
            elif expression.operator == Operator.NOT_REGEX.value:
                value = escape_param(str(expression.value))
                text = f"NOT match({col_ref}, {value})"
            elif expression.operator in [
                Operator.EQUALS.value,
                Operator.NOT_EQUALS.value,
            ]:
                if expression.value_type == LiteralKind.NULL:
                    text = (
                        f"{col_ref} IS NULL"
                        if expression.operator == Operator.EQUALS.value
                        else f"{col_ref} IS NOT NULL"
                    )
                elif expression.value_type == LiteralKind.BOOLEAN:
                    bool_literal = "true" if expression.value else "false"
                    text = f"{col_ref} {expression.operator} {bool_literal}"
                else:
                    value = _escape_value_for_column(
                        expression.value, expression, column
                    )
                    text = f"{col_ref} {expression.operator} {value}"
            else:
                value = _escape_value_for_column(expression.value, expression, column)
                text = f"{col_ref} {expression.operator} {value}"
    return text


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
    a degenerate single-branch wrapper. Used by ``wrap_child`` in the parent
    combine step to decide whether to add parens.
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
        # For negated truthy expressions, generate falsy SQL directly
        if is_negated and root.expression.operator == Operator.TRUTHY.value:
            text = _falsy_expression_to_sql_where(
                expression=root.expression, columns=columns
            )
            is_negated = False  # Already handled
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
        sql_op = BOOL_OP_TO_SQL[parent_op]
        if opts.format and (
            "\n" in left_sql or "\n" in right_sql or left_op or right_op
        ):
            text = f"{left_sql}\n{sql_op} {right_sql}"
        else:
            text = f"{left_sql} {sql_op} {right_sql}"
        effective_op = parent_op
    elif left_text:
        # Degenerate single-branch wrapper: propagate child's effective_op
        # upward so the grandparent sees the real inner operator.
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
        effective_op = ""  # NOT-wrapped output is atomic

    return text, effective_op


def to_sql_where(
    root: Node,
    columns: Mapping[str, Column],
    registry: Optional[TransformerRegistry] = None,
    default_timezone: str = "UTC",
) -> str:
    """
    Returns ClickHouse WHERE clause for given tree and columns
    """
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
    """Returns ClickHouse WHERE clause honoring ``options`` (formatting + tz)."""
    # The walk gets the expanded map, so that the expansion occurs one time
    # for the tree and not one time for each expression.
    columns = expand_columns(columns)
    TransformerBudget("clickhouse", registry).add_tree(root, columns)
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
        column, path = _resolve_column(key, columns)
        _build_select_expr(column, path)


def _resolve_rhs_column_ref(value: str, columns: Mapping[str, Column]) -> Optional[str]:
    try:
        key = parse_key(value)
    except Exception:
        return None
    try:
        column, path = _resolve_column(key, columns)
    except FlyqlError:
        return None
    return _build_select_expr(column, path)


def _resolve_column(
    key: Key, columns: Mapping[str, Column]
) -> Tuple[Column, List[str]]:
    segments = key.segments
    for i in range(longest_prefix(segments, columns), 0, -1):
        candidate_key = ".".join(segments[:i])
        if candidate_key not in columns:
            continue
        column = columns[candidate_key]
        if has_children(column):
            raise group_column_error(segments, i, column)
        return column, segments[i:]
    raise FlyqlError(f"unknown column: {key.raw}")


def _build_select_expr(column: Column, path: List[str]) -> str:
    col_id = get_identifier(column)

    if not path:
        return col_id

    if column.flyql_type == Type.JSON:
        for part in path:
            validate_json_path_part(part)
        path_parts = [f"`{part}`" for part in path]
        return f"{col_id}.{'.'.join(path_parts)}"

    if column.flyql_type == Type.JSONString:
        json_path_parts = [escape_param(p) for p in path]
        return f"JSONExtractString({col_id}, {', '.join(json_path_parts)})"

    if column.flyql_type == Type.Map:
        map_key = ".".join(path)
        escaped_key = escape_param(map_key)
        return f"{col_id}[{escaped_key}]"

    if column.flyql_type == Type.Array:
        index_str = ".".join(path)
        try:
            index = parse_array_index(index_str)
        except ValueError as err:
            raise FlyqlError(
                f"invalid array index, expected number: {index_str}"
            ) from err
        sql_index = index + 1
        return f"{col_id}[{sql_index}]"

    raise FlyqlError(f"path access on non-composite column type: {column.name}")


def to_sql_select(
    text: str,
    columns: Mapping[str, Column],
    registry: Optional[TransformerRegistry] = None,
) -> SelectResult:
    """Generate a ClickHouse SELECT clause from a column expression string."""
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
    """Generate a ClickHouse SELECT clause honoring ``options`` (formatting)."""
    columns = expand_columns(columns)
    parsed_cols = parse_columns(
        text, capabilities={"transformers": True, "renderers": True}
    )
    select_columns: List[SelectColumn] = []
    exprs: List[str] = []
    budget = TransformerBudget("clickhouse", registry)

    for parsed in parsed_cols:
        key = parse_key(parsed.name, 0)
        key.transformers = _to_key_transformers(parsed.transformers)
        column, path = _resolve_column(key, columns)

        sql_expr = _build_select_expr(column, path)
        if key.transformers:
            validate_transformer_chain(key.transformers, registry=registry)
            budget.add(len(sql_expr), key.transformers)
            sql_expr = apply_transformer_sql(
                sql_expr, key.transformers, "clickhouse", registry=registry
            )

        alias = parsed.alias or ""
        if alias:
            sql_expr = f"{sql_expr} AS {_quote_alias(alias)}"
        elif path:
            # The name has no transformer part, so a "|" here is in a
            # quoted segment and belongs to the name.
            alias = key.raw
            sql_expr = f"{sql_expr} AS {_quote_alias(alias)}"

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
