import json
from pathlib import Path

import pytest

from flyql.columns import ParserError, parse, parse_to_dicts, serialize

DATA_DIR = Path(__file__).resolve().parents[3] / "tests-data" / "columns"
CAPABILITIES = {"transformers": True, "renderers": True}
PARSER_FILES = [
    "basic.json",
    "transformers.json",
    "renderers.json",
    "errors.json",
    "renderers_errors.json",
    "parameters.json",
]


def _load(path):
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def _content(column):
    """What a round trip must keep: all but the source text of the name."""
    return {
        "segments": column["segments"],
        "transformers": column.get("transformers") or [],
        "alias": column.get("alias") or None,
        "renderers": column.get("renderers") or [],
    }


_SUITE = _load(DATA_DIR / "serializer.json")


@pytest.mark.parametrize("test_case", _SUITE["tests"], ids=lambda case: case["name"])
def test_serialize_from_shared_data(test_case):
    columns = test_case["columns"]
    if test_case["expected_result"] == "error":
        with pytest.raises(ValueError) as error:
            serialize(columns)
        assert test_case["expected_error_contains"] in str(error.value)
        return

    text = serialize(columns)
    assert text == test_case["expected_text"]
    if not text:
        return

    parsed = parse_to_dicts(text, capabilities=CAPABILITIES)
    assert len(parsed) == len(columns)
    for got, want in zip(parsed, columns):
        expected = dict(want)
        expected.setdefault("segments", got["segments"])
        assert _content(got) == _content(expected)


def _parser_inputs():
    # A list: pytest does not accept a generator in parametrize.
    params = []
    for filename in PARSER_FILES:
        suite = _load(DATA_DIR / "parser" / filename)
        default = suite.get("default_capabilities")
        for case in suite["tests"]:
            capabilities = case.get("capabilities")
            if capabilities is None:
                capabilities = default
            params.append(
                pytest.param(
                    case["input"], capabilities, id=f"{filename}:{case['name']}"
                )
            )
    return params


@pytest.mark.parametrize("text,capabilities", _parser_inputs())
def test_round_trip_on_parser_data(text, capabilities):
    """parse(serialize(parse(x))) equals parse(x)."""
    try:
        first = parse(text, capabilities=capabilities)
    except ParserError:
        return
    serialized = serialize(first)
    second = parse(serialized, capabilities=capabilities)
    assert [column.as_dict() for column in second] == [
        column.as_dict() for column in first
    ]
    assert serialize(second) == serialized
    # The plain-object form gives the same text.
    assert serialize([column.as_dict() for column in first]) == serialized


def test_round_trip_runs_on_many_inputs():
    count = 0
    for param in _parser_inputs():
        text, capabilities = param.values
        try:
            parse(text, capabilities=capabilities)
        except ParserError:
            continue
        count += 1
    assert count >= 20


def test_parsed_column_built_by_the_host_uses_its_name():
    from flyql.columns import ParsedColumn

    column = ParsedColumn("message", [{"name": "upper", "arguments": []}], "MSG")
    assert serialize([column]) == "message|upper as MSG"
