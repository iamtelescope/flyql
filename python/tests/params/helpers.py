import json
from pathlib import Path
from typing import Any, Dict, List

import pytest

from flyql import ColumnRef, FlyqlError, Unset, bind_params, parse

PARAMS_DIR = Path(__file__).parent.parent.parent.parent / "tests-data" / "params"


def with_markers(value: Any) -> Any:
    """Change the marker texts of the fixtures to Unset and ColumnRef."""
    if value == "__flyql_unset__":
        return Unset
    if isinstance(value, list):
        return [with_markers(item) for item in value]
    if isinstance(value, dict):
        if "$columnref" in value:
            return ColumnRef(value["$columnref"])
        return {key: with_markers(item) for key, item in value.items()}
    return value


def load_cases(name: str) -> List[Any]:
    data = json.loads((PARAMS_DIR / f"{name}.json").read_text(encoding="utf-8"))
    return [pytest.param(case, id=case["name"]) for case in data["tests"]]


def first_expression(node):
    if node is None:
        return None
    if node.expression is not None:
        return node.expression
    return first_expression(node.left) or first_expression(node.right)


def bind_case(case: Dict[str, Any], **options):
    """Bind the case. Return the first expression, or None for an error case."""
    root = parse(case["input"]).root
    params = with_markers(case["params"])
    if case["expected_result"] == "error":
        with pytest.raises(FlyqlError) as exc_info:
            bind_params(root, params, **options)
        assert case["expected_error_contains"] in str(exc_info.value)
        return None
    bind_params(root, params, **options)
    return first_expression(root)
