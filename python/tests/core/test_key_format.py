"""Key builder: format_key / format_key_segment and the round trip through
the key parser, the query parser and the columns parser."""

import json
import random
from pathlib import Path
from typing import Any, Dict, List

import pytest

from flyql import format_key, format_key_segment, parse_key
from flyql.columns import parse as columns_parse
from flyql.core.parser import parse
from flyql.core.tree import Node

FIXTURE_PATH = (
    Path(__file__).parent.parent.parent.parent
    / "tests-data"
    / "core"
    / "key_format.json"
)
CASES: List[Dict[str, Any]] = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))[
    "tests"
]


def _query_keys(text: str) -> List[List[str]]:
    keys: List[List[str]] = []
    stack: List[Any] = [parse(text).root]
    while stack:
        node = stack.pop()
        if not isinstance(node, Node):
            continue
        if node.expression is not None:
            keys.append(node.expression.key.segments)
        stack.append(node.left)
        stack.append(node.right)
    return keys


def _columns_keys(text: str) -> List[List[str]]:
    return [col.segments for col in columns_parse(text, {"transformers": True})]


def assert_round_trip(segments: List[str]) -> None:
    text = format_key(segments)
    assert parse_key(text).segments == segments
    for query in (f"{text} = 1", f"{text}=1", f"a=1 and {text}=1"):
        assert segments in _query_keys(query), query
    for columns in (text, f"{text}|upper as x", f"a, {text} as y"):
        assert segments in _columns_keys(columns), columns


@pytest.mark.parametrize("case", CASES, ids=[case["name"] for case in CASES])
def test_shared_key_format(case: Dict[str, Any]) -> None:
    segments = case["segments"]
    assert format_key(segments) == case["expected"]
    for segment in segments:
        assert format_key_segment(segment) == format_key([segment])
    if segments:
        assert_round_trip(segments)


def test_round_trip_of_random_segments() -> None:
    rng = random.Random(20261206)
    alphabet = list("ab1_-/:@. '\"\\\n\t\r|,=()><!~%*[]#$&;{}`?+^") + [
        "д",
        "😀",
        "é",
        "\x00",
        "\x1f",
        "not",
        "and",
        "in",
    ]
    for _ in range(3000):
        segments = [
            "".join(rng.choice(alphabet) for _ in range(rng.randint(0, 6)))
            for _ in range(rng.randint(1, 4))
        ]
        assert_round_trip(segments)
