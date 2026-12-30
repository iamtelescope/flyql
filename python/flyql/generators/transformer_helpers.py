from typing import Any, List, Mapping, Optional, Tuple

from flyql.core.constants import Operator
from flyql.core.exceptions import FlyqlError
from flyql.core.key import KeyTransformer
from flyql.core.parameter import Parameter
from flyql.core.tree import Node
from flyql.flyql_type import Type
from flyql.generators._nested import longest_prefix
from flyql.transformers.base import Transformer
from flyql.transformers.registry import TransformerRegistry, default_registry

# A cast writes its input more than one time, so a chain of casts multiplies the
# SQL. The first limit is for one chain, the second one for the full statement.
MAX_COLUMN_COPIES = 100
MAX_TRANSFORMER_SQL = 1_000_000
# The SQL of these conditions has the chain two times: a null test and a
# comparison.
_DOUBLE_OPERATORS = (Operator.TRUTHY.value, Operator.NOT_HAS.value)
_ESCAPED = "'\"`\\"


def refuse_unbound_arguments(transformers: List[KeyTransformer]) -> None:
    """Raise if an argument of a transformer is a parameter without a value."""
    for t in transformers:
        for arg in t.arguments:
            if isinstance(arg, Parameter):
                raise FlyqlError(
                    f"unbound parameter '${arg.name}' in transformer argument — call bind_params() before generating SQL"
                )


def _argument_count_error(t: KeyTransformer, transformer: Transformer) -> Optional[str]:
    schema = transformer.arg_schema
    required_count = sum(1 for s in schema if s.required)
    max_count = len(schema)
    got = len(t.arguments)
    if required_count <= got <= max_count:
        return None
    if required_count == max_count:
        return f"{t.name} expects {required_count} arguments, got {got}"
    return f"{t.name} expects {required_count}..{max_count} arguments, got {got}"


def _chain_size(
    transformers: List[KeyTransformer],
    dialect: str,
    registry: TransformerRegistry,
    uses: int = 1,
) -> Tuple[int, int]:
    """Return how many times the SQL has the column, and the length of the
    other text. ``uses`` is how many times the SQL has the chain. The function
    does not build the SQL: it measures each transformer with two short names.
    A chain that is not correct is measured up to its error, which
    ``apply_transformer_sql`` gives."""
    copies, text = 1, 0
    for t in transformers:
        transformer = registry.get(t.name)
        if (
            transformer is None
            or _argument_count_error(t, transformer)
            or any(isinstance(arg, Parameter) for arg in t.arguments)
        ):
            break
        try:
            size = len(transformer.sql(dialect, "a", t.arguments))
            growth = max(len(transformer.sql(dialect, "aa", t.arguments)) - size, 0)
        except Exception:  # pylint: disable=broad-exception-caught
            # A wrong argument. The build of the SQL gives the same error.
            break
        copies = max(copies * growth, 1)
        text = text * growth + max(size - growth, 0)
        if copies * uses > MAX_COLUMN_COPIES:
            raise FlyqlError(
                f"too many transformers: the SQL has the column more than {MAX_COLUMN_COPIES} times"
            )
    return copies * uses, text * uses


class TransformerBudget:
    """Counts the SQL of all transformers of one statement."""

    def __init__(self, dialect: str, registry: Optional[TransformerRegistry]) -> None:
        self._dialect = dialect
        self._registry = registry if registry is not None else default_registry()
        self._total = 0

    def add(
        self, column_length: int, transformers: List[KeyTransformer], uses: int = 1
    ) -> None:
        """Add a chain before its SQL is built."""
        if not transformers:
            return
        copies, text = _chain_size(transformers, self._dialect, self._registry, uses)
        self._total += copies * column_length + text
        if self._total > MAX_TRANSFORMER_SQL:
            raise FlyqlError(
                f"transformers make too much SQL: the limit is {MAX_TRANSFORMER_SQL} characters"
            )

    def add_tree(self, node: Optional[Node], columns: Mapping[str, Any]) -> None:
        """Add the chains of a query. ``columns`` must come from
        ``expand_columns``."""
        if node is None:
            return
        if node.expression is not None and node.expression.key.transformers:
            key = node.expression.key
            operator = node.expression.operator
            uses = 2 if operator in _DOUBLE_OPERATORS else 1
            length, path_type = _measure_column(key.segments, columns)
            if self._dialect == "clickhouse":
                if path_type == Type.JSON and operator == Operator.NOT_REGEX.value:
                    # A null test and a comparison.
                    uses = 2
                first = get_transformer_input_type(key.transformers, self._registry)
                if path_type == Type.JSONString and first is Type.Any:
                    # The leaf reads the type, the text and the raw value.
                    length = length * 3 + 80
            self.add(length, key.transformers, uses)
        self.add_tree(node.left, columns)
        self.add_tree(node.right, columns)


def _measure_column(
    segments: List[str], columns: Mapping[str, Any]
) -> Tuple[int, Optional[Type]]:
    """Return the approximate length of the SQL of a column, and the type of
    the column when the key has a path in it."""
    # Each segment has quotes and an operator. The SQL escapes some characters.
    length = sum(
        len(segment) + 8 + sum(c in _ESCAPED or c < " " for c in segment)
        for segment in segments
    )
    for i in range(longest_prefix(segments, columns), 0, -1):
        column = columns.get(".".join(segments[:i]))
        if column is not None:
            length += len(getattr(column, "raw_identifier", "") or "")
            return length, column.flyql_type if i < len(segments) else None
    return length, None


def apply_transformer_sql(
    column_ref: str,
    transformers: List[KeyTransformer],
    dialect: str,
    registry: Optional[TransformerRegistry] = None,
) -> str:
    if not transformers:
        return column_ref

    refuse_unbound_arguments(transformers)
    if registry is None:
        registry = default_registry()

    _chain_size(transformers, dialect, registry)
    result = column_ref
    for t in transformers:
        transformer = registry.get(t.name)
        if transformer is None:
            raise FlyqlError(f"unknown transformer: {t.name}")
        error = _argument_count_error(t, transformer)
        if error:
            raise FlyqlError(error)
        result = transformer.sql(dialect, result, t.arguments)
    return result


def get_transformer_output_type(
    transformers: List[KeyTransformer],
    registry: Optional[TransformerRegistry] = None,
) -> Optional[Type]:
    if not transformers:
        return None
    if registry is None:
        registry = default_registry()
    last = registry.get(transformers[-1].name)
    return last.output_type if last else None


def get_transformer_input_type(
    transformers: List[KeyTransformer],
    registry: Optional[TransformerRegistry] = None,
) -> Optional[Type]:
    if not transformers:
        return None
    if registry is None:
        registry = default_registry()
    first = registry.get(transformers[0].name)
    return first.input_type if first else None


_SCALAR_TRUTHY_TYPES = (Type.String, Type.Int, Type.Float, Type.Bool)


def truthy_value_sql(expr: str, value_type: Optional[Type]) -> str:
    """Return the value part of a truthy test for an expression of the given
    type. The caller tests the presence of the value. With no type, the
    expression is a string."""
    if value_type in (Type.Int, Type.Float):
        return f"{expr} != 0"
    if value_type == Type.Bool:
        return expr
    if value_type is None or value_type == Type.String:
        return f"{expr} != ''"
    return f"{expr} IS NOT NULL"


def falsy_value_sql(expr: str, value_type: Optional[Type]) -> str:
    """Return the negation of truthy_value_sql."""
    if value_type in (Type.Int, Type.Float):
        return f"{expr} = 0"
    if value_type == Type.Bool:
        return f"NOT {expr}"
    if value_type is None or value_type == Type.String:
        return f"{expr} = ''"
    return f"{expr} IS NULL"


def falsy_chain_value_sql(
    expr: str,
    transformers: List[KeyTransformer],
    registry: Optional[TransformerRegistry] = None,
) -> str:
    """Return the value part of a falsy test for the result of a transformer
    chain. A chain that starts with a transformer that accepts any input (a
    cast) can give null for a value that is present, and null is falsy, so
    the test also accepts null."""
    output_type = get_transformer_output_type(transformers, registry)
    if get_transformer_input_type(transformers, registry) is Type.Any:
        return falsy_sql(expr, output_type)
    return falsy_value_sql(expr, output_type)


def truthy_sql(expr: str, value_type: Optional[Type]) -> str:
    """Return the full truthy test for an expression of the given type. It is
    the same test as the test for a column of that type."""
    if value_type == Type.Bool:
        return expr
    if value_type is not None and value_type not in _SCALAR_TRUTHY_TYPES:
        return f"({expr} IS NOT NULL)"
    return f"({expr} IS NOT NULL AND {truthy_value_sql(expr, value_type)})"


def falsy_sql(expr: str, value_type: Optional[Type]) -> str:
    """Return the negation of truthy_sql."""
    if value_type == Type.Bool:
        return f"NOT {expr}"
    if value_type is not None and value_type not in _SCALAR_TRUTHY_TYPES:
        return f"({expr} IS NULL)"
    return f"({expr} IS NULL OR {falsy_value_sql(expr, value_type)})"


def validate_transformer_chain(
    transformers: List[KeyTransformer],
    registry: Optional[TransformerRegistry] = None,
    base_type: Type = Type.String,
) -> None:
    if not transformers:
        return

    if registry is None:
        registry = default_registry()

    current_type = base_type
    for i, t in enumerate(transformers):
        transformer = registry.get(t.name)
        if transformer is None:
            raise FlyqlError(f"unknown transformer: {t.name}")
        if (
            transformer.input_type is not Type.Any
            and transformer.input_type != current_type
        ):
            raise FlyqlError(
                f"transformer chain type error: '{t.name}' at position {i} "
                f"requires {transformer.input_type.value} input, "
                f"but received {current_type.value}"
            )
        current_type = transformer.output_type
