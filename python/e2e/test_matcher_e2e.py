"""Matcher E2E tests for Python FlyQL — in-memory evaluation parity with database results."""

import json
import sys
from pathlib import Path
from typing import Any, Optional

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from flyql.matcher.evaluator import Evaluator  # noqa: E402
from flyql.matcher.record import Record  # noqa: E402
from flyql.core.parser import parse  # noqa: E402
from case_params import bind_case  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
TEST_DATA_DIR = REPO_ROOT / "tests-data" / "e2e"

_results: list[dict[str, Any]] = []


def load_json(path: Path) -> Any:
    return json.loads(path.read_text())


ROWS = load_json(TEST_DATA_DIR / "rows.json")["rows"]


def load_test_cases() -> list[dict[str, Any]]:
    data = load_json(TEST_DATA_DIR / "test_cases.json")
    return [
        tc
        for tc in data["tests"]
        if not any(
            x in tc["flyql"]
            for x in [
                "tags.",
                "metadata.",
                "meta_json.",
                "hello*'",
                "'*@",
                "created_at<=",
                "created_ts",
                "ago(",
                "now()",
                "today()",
                "startOf(",
                # SQL NOT IN follows three-valued logic and drops NULL rows;
                # the schema-free matcher matches them (see docs syntax/lists).
                "nullable_field not in",
            ]
        )
    ]


def match_row(
    query: str, params: Optional[dict[str, Any]], data: dict[str, Any]
) -> bool:
    result = parse(query)
    bind_case(result.root, params)
    evaluator = Evaluator()
    record = Record(data)
    return evaluator.evaluate(result.root, record)


def ids_match(expected: list[int], got: list[int]) -> bool:
    return sorted(expected) == sorted(got)


@pytest.mark.parametrize(
    "name,flyql,params,expected_ids",
    [
        (tc["name"], tc["flyql"], tc.get("params"), tc["expected_ids"])
        for tc in load_test_cases()
    ],
    ids=[tc["name"] for tc in load_test_cases()],
)
def test_matcher_where(
    name: str, flyql: str, params: Optional[dict[str, Any]], expected_ids: list[int]
) -> None:
    result: dict[str, Any] = {
        "kind": "where",
        "database": "matcher",
        "name": name,
        "flyql": flyql,
        "sql": "(in-memory)",
        "expected_ids": expected_ids,
        "returned_ids": [],
        "passed": False,
        "error": "",
    }

    try:
        matched_ids = [row["id"] for row in ROWS if match_row(flyql, params, row)]
        result["returned_ids"] = matched_ids
        result["passed"] = ids_match(expected_ids, matched_ids)
        _results.append(result)
        assert result["passed"], f"expected {expected_ids}, got {matched_ids}"
    except Exception as e:
        result["error"] = str(e)
        _results.append(result)
        raise
