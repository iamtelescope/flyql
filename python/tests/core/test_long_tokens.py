"""The parsers must do linear work on a long token.

CPython copies the full string on ``self.attr += char``. A parser that collects
a token that way does quadratic work, and one long token can block a process.
These tests compare the parse time of an input with the time of an input that
is 8 times longer. Linear work gives a ratio near 8. Quadratic work gives a
ratio near 64.
"""

import time
from typing import Callable

import pytest

from flyql import parse
from flyql.columns import parse as parse_columns
from flyql.core._token_buffer import TokenBuffer
from flyql.core.exceptions import FlyqlError
from flyql.core.key import parse_key
from flyql.core.parser import Parser, ParserError
from flyql.tokenize import tokenize

SMALL = 10_000
FACTOR = 8
# Linear work gives a ratio of about 9 on these sizes. The code that these
# tests guard against (a string that grows by ``+=`` on an attribute) gives
# about 25, and more on longer input.
MAX_RATIO = FACTOR * 2


def _best_time(fn: Callable[[str], object], text: str) -> float:
    best = float("inf")
    for _ in range(3):
        start = time.perf_counter()
        try:
            fn(text)
        except FlyqlError:
            pass
        best = min(best, time.perf_counter() - start)
    return best


ATTEMPTS = 3


def _assert_linear(fn: Callable[[str], object], make: Callable[[int], str]) -> None:
    # A busy machine (a shared CI runner) can slow down one measurement.
    # Quadratic code is slow in each attempt, so one good attempt is proof
    # that the work is linear.
    ratio = small = large = 0.0
    for _ in range(ATTEMPTS):
        small = _best_time(fn, make(SMALL))
        large = _best_time(fn, make(SMALL * FACTOR))
        ratio = large / max(small, 1e-9)
        if ratio < MAX_RATIO:
            return
    raise AssertionError(
        f"{FACTOR}x longer input took {ratio:.1f}x longer "
        f"({small:.4f}s -> {large:.4f}s) in {ATTEMPTS} attempts: "
        "the work is not linear"
    )


QUERY_CASES = {
    "value": lambda n: "k=" + "a" * n,
    "single_quoted_value": lambda n: "k='" + "a" * n + "'",
    "double_quoted_value": lambda n: 'k="' + "a" * n + '"',
    "key": lambda n: "a" * n + "=1",
    "quoted_key_segment": lambda n: "'" + "a" * n + "'=1",
    "escaped_key_segment": lambda n: "\\a" * (n // 2) + "=1",
    "key_segments": lambda n: "a." * (n // 2) + "b=1",
    "transformer_argument": lambda n: "k|split('" + "a" * n + "')=1",
    "operator_run": lambda n: "k" + "=" * n + "1",
    "in_list_value": lambda n: "k in ['" + "a" * n + "']",
    "in_list_unquoted_value": lambda n: "k in [" + "1" * n + "]",
    "in_list_parameter": lambda n: "k in [$" + "a" * n + "]",
    "function_argument": lambda n: "k=ago('" + "a" * n + "')",
    "function_duration": lambda n: "k=ago(" + "1" * n + "h)",
    "function_parameter": lambda n: "k=ago($" + "a" * n + ")",
    "parameter": lambda n: "k=$" + "a" * n,
}

COLUMN_CASES = {
    "column": lambda n: "a" * n,
    "alias": lambda n: "a as " + "b" * n,
    "alias_with_spaces": lambda n: "a as " + "b " * (n // 2) + "b",
    "transformer": lambda n: "a|" + "b" * n,
    "transformer_argument": lambda n: "a|b('" + "c" * n + "')",
    "transformer_unquoted_argument": lambda n: "a|b(" + "1" * n + ")",
    "renderer": lambda n: "a as b|" + "c" * n,
    "renderer_argument": lambda n: "a as b|c('" + "d" * n + "')",
}

COLUMN_CAPABILITIES = {"transformers": True, "renderers": True}


def _parse_columns(text: str) -> object:
    return parse_columns(text, capabilities=COLUMN_CAPABILITIES)


@pytest.mark.parametrize("name", sorted(QUERY_CASES))
def test_parse_long_token_is_linear(name: str) -> None:
    _assert_linear(parse, QUERY_CASES[name])


@pytest.mark.parametrize("name", sorted(QUERY_CASES))
def test_tokenize_long_token_is_linear(name: str) -> None:
    _assert_linear(tokenize, QUERY_CASES[name])


@pytest.mark.parametrize("name", sorted(COLUMN_CASES))
def test_columns_parse_long_token_is_linear(name: str) -> None:
    _assert_linear(_parse_columns, COLUMN_CASES[name])


def test_long_token_text_is_kept() -> None:
    text = "".join(chr(ord("a") + i % 26) for i in range(50_000))
    expression = parse(f"{text}='{text}'").root.left.expression
    assert expression.key.segments == [text]
    assert expression.value == text


def test_long_in_list_text_is_kept() -> None:
    text = "ab" * 25_000
    expression = parse(f"k in ['{text}', {'7' * 10}, $name]").root.left.expression
    assert expression.values[0] == text
    assert expression.values[1] == 7777777777
    assert expression.values[2].name == "name"


def test_long_key_segments_are_kept() -> None:
    first = "a" * 30_000
    second = "b c" * 10_000
    key = parse_key(f"{first}.'{second}'.\\x\\y")
    assert key.segments == [first, second, "xy"]
    assert key.quoted_segments == [False, True, False]


def test_columns_long_token_text_is_kept() -> None:
    column = "c" * 30_000
    alias = "my alias " * 3_000 + "end"
    argument = "x" * 30_000
    parsed = _parse_columns(f"{column}|upper('{argument}') as {alias}   , other")
    assert parsed[0].name == column
    assert parsed[0].alias == alias
    assert parsed[0].transformers[0]["name"] == "upper"
    assert parsed[0].transformers[0]["arguments"] == [argument]
    assert parsed[1].name == "other"


def test_long_operator_run_is_rejected() -> None:
    with pytest.raises(ParserError) as info:
        parse("k" + "=" * 100_000 + "1")
    assert "unknown operator" in str(info.value)
    # The parser does not keep the full run of operator characters.
    assert len(str(info.value)) < 200


@pytest.mark.parametrize(
    "query",
    [
        "k=$" + "1" * 5_000,
        "k in [$" + "1" * 5_000 + "]",
        "k=ago($" + "1" * 5_000 + ")",
    ],
)
def test_long_positional_parameter_does_not_crash(query: str) -> None:
    # CPython refuses to convert more than 4300 digits to an integer.
    parse(query)


@pytest.mark.parametrize(
    "query",
    [
        "k=$" + "0" * 5_000,
        "k in [$" + "0" * 5_000 + "]",
        "k=ago($" + "0" * 5_000 + ")",
        "k=$0",
        "k=$00",
    ],
)
def test_zero_positional_parameter_is_rejected(query: str) -> None:
    with pytest.raises(ParserError) as info:
        parse(query)
    assert "1-indexed" in str(info.value)


def test_long_duration_number_is_a_parser_error() -> None:
    with pytest.raises(ParserError) as info:
        parse("k=ago(" + "1" * 5_000 + "h)")
    assert "invalid duration value" in str(info.value)


class _Holder:
    text = TokenBuffer()
    _private = TokenBuffer()

    def __init__(self) -> None:
        self.text = ""
        self._private = ""


def test_token_buffer_reads_and_assigns_as_str() -> None:
    holder = _Holder()
    assert holder.text == ""
    assert _Holder.text.is_empty(holder)
    _Holder.text.append(holder, "a")
    _Holder.text.append(holder, "bc")
    assert not _Holder.text.is_empty(holder)
    assert holder.text == "abc"
    assert holder.text == "abc"
    _Holder.text.append(holder, "d")
    assert holder.text == "abcd"
    holder.text = holder.text.rstrip("d")
    assert holder.text == "abc"
    holder.text = ""
    assert holder.text == ""
    assert _Holder.text.is_empty(holder)


def test_token_buffer_is_separate_for_each_instance_and_attribute() -> None:
    first, second = _Holder(), _Holder()
    _Holder.text.append(first, "one")
    _Holder._private.append(first, "two")
    assert (first.text, first._private) == ("one", "two")
    assert (second.text, second._private) == ("", "")
    assert isinstance(_Holder.text, TokenBuffer)


def test_parser_token_attributes_are_strings() -> None:
    parser = Parser()
    parser.parse("status=200", raise_error=False)
    assert isinstance(parser.key, str)
    assert isinstance(parser.value, str)
    assert isinstance(parser.key_value_operator, str)
