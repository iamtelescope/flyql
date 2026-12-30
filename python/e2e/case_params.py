"""Binding of the ``params`` of a case in tests-data/e2e/test_cases.json."""

from typing import Any, Optional

from flyql import ColumnRef, Unset, bind_params
from flyql.core.tree import Node


def _with_markers(value: Any) -> Any:
    """Change the marker texts of the cases to Unset and ColumnRef."""
    if value == "__flyql_unset__":
        return Unset
    if isinstance(value, dict):
        return ColumnRef(value["$columnref"])
    return value


def bind_case(root: Node, params: Optional[dict[str, Any]]) -> None:
    if params is not None:
        values = {name: _with_markers(value) for name, value in params.items()}
        bind_params(root, values, interpolate=True)
