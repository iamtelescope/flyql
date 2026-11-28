"""Bridge from dialect columns to the canonical ``flyql.ColumnSchema``.

The validator (``diagnose``) and the editor work on the canonical schema. Each
dialect package exports ``to_flyql_schema``, which is this function: the
dialect columns of the three dialects have the same public attributes.
"""

from typing import Any, Dict, Iterable

from flyql.core.column import Column as FlyQLColumn
from flyql.core.column import ColumnSchema
from flyql.flyql_type import Type


def _to_flyql_column(column: Any) -> FlyQLColumn:
    """Convert a nested dialect column to a canonical column.

    A column with children becomes a nested column of type Struct, so that
    the validator reports a segment that names no child. A nested column has
    the name of its definition (``match_name``): its raw identifier can be an
    SQL expression, which is not a name.
    """
    if not column.children:
        return FlyQLColumn(
            name=column.match_name,
            column_type=column.flyql_type,
            values=column.values,
            display_name=column.display_name,
        )
    children: Dict[str, FlyQLColumn] = {
        child.match_name: _to_flyql_column(child)
        for child in column.children
        if child is not None
    }
    return FlyQLColumn(
        name=column.match_name,
        column_type=Type.Struct,
        display_name=column.display_name,
        children=children,
    )


def to_flyql_schema(columns: Iterable[Any]) -> ColumnSchema:
    """Build a canonical ``ColumnSchema`` from dialect columns.

    A flat column keeps its name, type and values. A column with children
    becomes a nested column, with each child under the name of its
    definition.
    """
    result: Dict[str, FlyQLColumn] = {}
    for column in columns:
        if column is None:
            continue
        if column.children:
            result[column.name] = _to_flyql_column(column)
            continue
        result[column.name] = FlyQLColumn(
            name=column.name,
            column_type=column.flyql_type,
            values=column.values,
            match_name=column.match_name,
        )
    return ColumnSchema(result)
