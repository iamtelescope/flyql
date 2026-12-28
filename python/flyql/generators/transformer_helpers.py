from typing import List, Optional

from flyql.core.exceptions import FlyqlError
from flyql.core.key import KeyTransformer
from flyql.flyql_type import Type
from flyql.transformers.registry import TransformerRegistry, default_registry


def apply_transformer_sql(
    column_ref: str,
    transformers: List[KeyTransformer],
    dialect: str,
    registry: Optional[TransformerRegistry] = None,
) -> str:
    if not transformers:
        return column_ref

    if registry is None:
        registry = default_registry()

    result = column_ref
    for t in transformers:
        transformer = registry.get(t.name)
        if transformer is None:
            raise FlyqlError(f"unknown transformer: {t.name}")
        schema = transformer.arg_schema
        required_count = sum(1 for s in schema if s.required)
        max_count = len(schema)
        got = len(t.arguments)
        if got < required_count or got > max_count:
            if required_count == max_count:
                raise FlyqlError(
                    f"{t.name} expects {required_count} arguments, got {got}"
                )
            raise FlyqlError(
                f"{t.name} expects {required_count}..{max_count} arguments, got {got}"
            )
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
