"""Tests for the agent reference (``flyql.reference``).

The same checks run in Go and JavaScript against the same files:

* ``docs/public/llms-full.txt`` — the full text, written by
  ``reference/generate.py``. Equality with it in all three languages proves
  that they return the same text.
* ``tests-data/reference/examples.json`` — each example of the text.
* ``reference/limits.json`` — the size limits.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, List, Optional

import pytest

import flyql
from flyql import (
    REFERENCE_SECTION_IDS,
    Transformer,
    TransformerRegistry,
    Type,
    reference,
    reference_section,
)
from flyql.columns import parse as parse_columns
from flyql.columns.exceptions import ParserError as ColumnsParserError
from flyql.reference_generated import REFERENCE_VERSION
from flyql.transformers import default_registry

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
FULL_TEXT = (REPO_ROOT / "docs" / "public" / "llms-full.txt").read_text(
    encoding="utf-8"
)
EXAMPLES = json.loads(
    (REPO_ROOT / "tests-data" / "reference" / "examples.json").read_text(
        encoding="utf-8"
    )
)
LIMITS = json.loads(
    (REPO_ROOT / "reference" / "limits.json").read_text(encoding="utf-8")
)
COLUMNS_CAPABILITIES = {"transformers": True, "renderers": True}


def test_full_text_matches_the_generated_file() -> None:
    assert reference() == FULL_TEXT


def test_section_ids() -> None:
    assert REFERENCE_SECTION_IDS == ("filter", "columns", "dates", "errors")
    assert list(LIMITS["sections"]) == list(REFERENCE_SECTION_IDS)


def test_text_states_the_package_version() -> None:
    pyproject = (REPO_ROOT / "python" / "pyproject.toml").read_text(encoding="utf-8")
    assert f'version = "{REFERENCE_VERSION}"' in pyproject
    assert reference().startswith(f"# FlyQL {REFERENCE_VERSION} reference\n")


@pytest.mark.parametrize("section_id", REFERENCE_SECTION_IDS)
def test_section(section_id: str) -> None:
    text = reference_section(section_id)
    header, body = text.split("\n\n", 2)[0], text.split("\n\n", 2)[2]
    assert header == f"# FlyQL {REFERENCE_VERSION} reference"
    assert body.startswith(f"## {section_id}\n")
    assert body in FULL_TEXT
    assert len(text.encode("utf-8")) <= LIMITS["sections"][section_id]


def test_unknown_section() -> None:
    with pytest.raises(ValueError, match="unknown reference section 'nope'"):
        reference_section("nope")


def test_total_size_limit() -> None:
    assert len(reference().encode("utf-8")) <= LIMITS["total"]


@pytest.mark.parametrize("query", EXAMPLES["filter"]["valid"])
def test_filter_example_parses(query: str) -> None:
    assert flyql.parse(query).root is not None


@pytest.mark.parametrize("query", EXAMPLES["filter"]["invalid"])
def test_filter_mistake_fails(query: str) -> None:
    with pytest.raises(flyql.ParserError):
        flyql.parse(query)


@pytest.mark.parametrize("text", EXAMPLES["columns"]["valid"])
def test_columns_example_parses(text: str) -> None:
    assert parse_columns(text, capabilities=dict(COLUMNS_CAPABILITIES))


@pytest.mark.parametrize("text", EXAMPLES["columns"]["invalid"])
def test_columns_mistake_fails(text: str) -> None:
    with pytest.raises(ColumnsParserError):
        parse_columns(text, capabilities=dict(COLUMNS_CAPABILITIES))


class _FirstTransformer(Transformer):
    description = "Return the first item."

    @property
    def name(self) -> str:
        return "first"

    @property
    def input_type(self) -> Type:
        return Type.Array

    @property
    def output_type(self) -> Type:
        return Type.String

    def sql(
        self, dialect: str, column_ref: str, args: Optional[List[Any]] = None
    ) -> str:
        return column_ref

    def apply(self, value: Any, args: Optional[List[Any]] = None) -> Any:
        return value


def test_host_registry_replaces_the_transformer_list() -> None:
    registry = TransformerRegistry()
    registry.register(_FirstTransformer())

    line = "- `first`: array -> string. Return the first item."
    for text in (reference(registry), reference_section("columns", registry)):
        assert line in text
        assert "- `upper`" not in text
    assert "- `upper`" in reference()
    assert reference_section("dates", registry) == reference_section("dates")


def test_examples_follow_the_host_registry() -> None:
    registry = TransformerRegistry()
    registry.register(_FirstTransformer())

    filter_text = reference_section("filter", registry)
    assert "message|lower" not in filter_text
    assert "level = 'error' and status >= 500" in filter_text

    columns_text = reference_section("columns", registry)
    for absent in ("|upper", "|lower", "|len", "|split", "count(*)"):
        assert absent not in columns_text
    assert "message msg          =>  message as msg" in columns_text
    assert "The output type of a step" in columns_text

    full_text = reference(registry)
    assert "\n\n\n" not in full_text
    assert "@@" not in full_text

    # A registry that has the transformers of an example keeps the example.
    upper = default_registry().get("upper")
    assert upper is not None
    registry.register(upper)
    columns_text = reference_section("columns", registry)
    assert "message|upper as msg" in columns_text
    assert "message|lower|len as size" not in columns_text


def test_columns_registry_marks_the_transformers_of_one_context() -> None:
    upper = default_registry().get("upper")
    assert upper is not None
    small = TransformerRegistry()
    small.register(upper)
    large = TransformerRegistry()
    large.register(upper)
    large.register(_FirstTransformer())

    first = "- `first`: array -> string. Return the first item."
    text = reference_section("columns", small, columns_registry=large)
    assert f"{first} Not valid in a filter.\n" in text
    assert "Not valid in a columns expression." not in text
    upper_line = next(line for line in text.split("\n") if line.startswith("- `upper`"))
    assert "Not valid" not in upper_line
    assert "message|upper as msg" in text
    full_text = reference(small, columns_registry=large)
    assert f"{first} Not valid in a filter.\n" in full_text

    text = reference_section("columns", large, columns_registry=small)
    assert f"{first} Not valid in a columns expression.\n" in text
    assert "Not valid in a filter." not in text

    same = reference_section("columns", small, columns_registry=small)
    assert same == reference_section("columns", small)
    assert "Not valid" not in same
