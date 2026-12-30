import pytest
from flyql.columns import parse as parse_columns
from flyql.columns.exceptions import ParserError as ColumnsParserError
from flyql.core.parser import parse, Parser, ParserError
from flyql.errors_generated import (
    CORE_PARSER_REGISTRY,
    ERR_EMPTY_INPUT,
    ERR_MAX_CONDITIONS_EXCEEDED,
    ERR_MAX_DEPTH_EXCEEDED,
    ERR_UNCLOSED_STRING,
    ERR_UNEXPECTED_EOF,
    ERR_UNMATCHED_PAREN_AT_EOF,
    ErrorEntry,
)
from .helpers import (
    load_test_data,
    ast_to_dict,
    compare_ast,
    format_ast_mismatch_message,
    normalize_ast_for_comparison,
)


def run_test_case(test_case):
    if test_case["expected_result"] == "error":
        with pytest.raises(ParserError) as exc_info:
            parse(test_case["input"])

        if "expected_error" in test_case:
            expected_error = test_case["expected_error"]
            if "errno" in expected_error:
                assert (
                    exc_info.value.errno == expected_error["errno"]
                ), f"Expected errno {expected_error['errno']}, got {exc_info.value.errno}"
            if "message_contains" in expected_error:
                assert expected_error["message_contains"] in str(exc_info.value), (
                    f"Expected message to contain '{expected_error['message_contains']}', "
                    f"got '{str(exc_info.value)}'"
                )
    else:
        result = parse(test_case["input"])
        actual_ast = normalize_ast_for_comparison(ast_to_dict(result.root))
        expected_ast = test_case["expected_ast"]

        assert compare_ast(actual_ast, expected_ast), format_ast_mismatch_message(
            test_case["name"], test_case["input"], expected_ast, actual_ast
        )


@pytest.mark.parametrize("test_case", load_test_data("basic.json")["tests"])
def test_basic_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("boolean.json")["tests"])
def test_boolean_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("complex.json")["tests"])
def test_complex_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("syntax.json")["tests"])
def test_syntax_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("whitespace.json")["tests"])
def test_whitespace_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("errors.json")["tests"])
def test_errors_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("quoted_keys.json")["tests"])
def test_quoted_keys_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("truthy.json")["tests"])
def test_truthy_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("not.json")["tests"])
def test_not_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("int64.json")["tests"])
def test_int64_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("has.json")["tests"])
def test_has_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize(
    "test_case", load_test_data("escaped_quotes_in_values.json")["tests"]
)
def test_escaped_quotes_in_values_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("types.json")["tests"])
def test_types_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("like.json")["tests"])
def test_like_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("null_errors.json")["tests"])
def test_null_errors_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("functions.json")["tests"])
def test_functions_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("parameters.json")["tests"])
def test_parameters_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("unicode.json")["tests"])
def test_unicode_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("precedence.json")["tests"])
def test_precedence_parsing(test_case):
    run_test_case(test_case)


@pytest.mark.parametrize("test_case", load_test_data("precedence.json")["tests"])
def test_precedence_raw_ast_shape(test_case):
    """Assert precedence.json cases pass on RAW ast_to_dict (no normalization).
    Guards against the normalization helper masking parser bugs."""
    result = parse(test_case["input"])
    actual_raw = ast_to_dict(result.root)
    expected_ast = test_case["expected_ast"]
    assert actual_raw == expected_ast, format_ast_mismatch_message(
        test_case["name"], test_case["input"], expected_ast, actual_raw
    )


@pytest.mark.parametrize("test_case", load_test_data("precedence.json")["tests"])
def test_normalize_idempotent_on_canonical_trees(test_case):
    """normalize_ast_for_comparison must be a byte-for-byte no-op on
    canonical precedence-correct parser output. If this fails, either the
    parser produces non-canonical trees (bug in Task 2) or the helper
    flattens/reshapes more than it should (bug in Task 4 audit)."""
    result = parse(test_case["input"])
    raw = ast_to_dict(result.root)
    normalized = normalize_ast_for_comparison(raw)
    assert normalized == raw, (
        f"normalize_ast_for_comparison is not idempotent on "
        f"{test_case['name']}\nraw: {raw}\nnorm: {normalized}"
    )


def test_unquoted_hyphen_keys():
    """Test that unquoted keys with hyphens are parsed correctly"""
    # Test simple hyphenated key
    result = parse("user-id = 123")
    assert result.root.left.expression.key.segments == ["user-id"]
    assert result.root.left.expression.value == 123

    # Test multi-segment key with hyphens
    result = parse('data.user-identifier = "john-doe"')
    assert result.root.left.expression.key.segments == ["data", "user-identifier"]
    assert result.root.left.expression.value == "john-doe"


def _build_nested_query(depth: int) -> str:
    return "(" * depth + "a=1" + ")" * depth


@pytest.mark.parametrize("test_case", load_test_data("max_depth.json")["tests"])
def test_max_depth_fixture(test_case):
    if "literal_query" in test_case:
        query = test_case["literal_query"]
    else:
        prefix = test_case.get("query_prefix", "")
        suffix = test_case.get("query_suffix", "")
        query = prefix + _build_nested_query(test_case["depth"]) + suffix

    parser = Parser()
    cfg = test_case.get("parser_config")
    if cfg is not None and "max_depth" in cfg:
        parser.max_depth = cfg["max_depth"]

    parser.parse(query, raise_error=False)

    if test_case["expected_result"] == "error":
        assert parser.errno != 0, f"expected error for {test_case['name']}"
        expected = test_case.get("expected_error", {})
        if "errno" in expected:
            assert parser.errno == expected["errno"]
        if "message_contains" in expected:
            assert expected["message_contains"] in parser.error_text
        if "message_equals" in expected:
            assert parser.error_text == expected["message_equals"]
    else:
        assert (
            parser.errno == 0
        ), f"unexpected error for {test_case['name']}: {parser.error_text}"
        assert parser.root is not None


@pytest.mark.parametrize("test_case", load_test_data("max_conditions.json")["tests"])
def test_max_conditions_fixture(test_case):
    if "literal_query" in test_case:
        query = test_case["literal_query"]
    else:
        query = test_case.get("separator", " or ").join(["a=1"] * test_case["count"])

    parser = Parser()
    cfg = test_case.get("parser_config")
    if cfg is not None and "max_conditions" in cfg:
        parser.max_conditions = cfg["max_conditions"]

    parser.parse(query, raise_error=False)

    if test_case["expected_result"] == "error":
        expected = test_case.get("expected_error", {})
        assert parser.errno == expected["errno"]
        assert parser.error_text == expected["message_equals"]
    else:
        assert (
            parser.errno == 0
        ), f"unexpected error for {test_case['name']}: {parser.error_text}"
        assert parser.root is not None


@pytest.mark.parametrize("test_case", load_test_data("max_transformers.json")["tests"])
def test_max_transformers_fixture(test_case):
    chain = "a" + "|f" * test_case["count"]
    capabilities = {"transformers": True}
    if "max_transformers" in test_case:
        capabilities["max_transformers"] = test_case["max_transformers"]
    parsers = [
        lambda: Parser(capabilities).parse(f"b = 1 or {chain} = 1"),
        lambda: Parser().parse(f"b = 1 or {chain} = 1", capabilities=capabilities),
        lambda: parse(f"b = 1 or {chain} = 1", capabilities=capabilities),
        lambda: parse_columns(f"b, {chain}, c", capabilities),
        lambda: parse_columns(f"b, {chain}", capabilities),
        lambda: parse_columns(f"b, {chain} as c", capabilities),
    ]
    for i, run in enumerate(parsers):
        if "exceeded" not in test_case:
            run()
            continue
        limit = test_case["exceeded"]
        with pytest.raises((ParserError, ColumnsParserError)) as exc_info:
            run()
        error = exc_info.value
        assert f"maximum number of transformers exceeded ({limit})" in str(error)
        assert error.errno == (81 if i < 3 else 22)
        start = (11 if i < 3 else 5) + 2 * limit
        assert error.range.start == start
        assert error.range.end == (9 + len(chain) if i < 3 else start + 1)


def test_max_conditions_error_is_raised():
    with pytest.raises(ParserError) as exc_info:
        parse(" or ".join(["a=1"] * 513))
    assert exc_info.value.errno == ERR_MAX_CONDITIONS_EXCEEDED
    assert str(exc_info.value) == "maximum number of conditions exceeded (512)"
    assert exc_info.value.error is not None
    assert exc_info.value.error.name == "ERR_MAX_CONDITIONS_EXCEEDED"


def test_syntax_error_takes_precedence_over_condition_limit():
    parser = Parser()
    parser.max_conditions = 1
    parser.parse("a== or b=1 or c=1", raise_error=False)
    assert parser.errno != 0
    assert parser.errno != ERR_MAX_CONDITIONS_EXCEEDED


def test_default_max_depth_allows_128():
    parser = Parser()
    parser.parse(_build_nested_query(128))
    assert parser.root is not None


def test_default_max_depth_rejects_129():
    parser = Parser()
    with pytest.raises(ParserError) as exc_info:
        parser.parse(_build_nested_query(129))
    assert exc_info.value.errno == ERR_MAX_DEPTH_EXCEEDED
    assert "maximum nesting depth exceeded" in str(exc_info.value)


def test_default_max_depth_error_message_includes_limit():
    parser = Parser()
    with pytest.raises(ParserError) as exc_info:
        parser.parse(_build_nested_query(129))
    assert str(exc_info.value) == "maximum nesting depth exceeded (128)"


def test_zero_disables_limit():
    parser = Parser()
    parser.max_depth = 0
    parser.parse(_build_nested_query(500))
    assert parser.root is not None


def test_negative_max_depth_disables_limit():
    parser = Parser()
    parser.max_depth = -1
    parser.parse(_build_nested_query(500))
    assert parser.root is not None


def test_depth_zero_after_successful_parse():
    parser = Parser()
    parser.parse("(a=1)")
    assert parser._depth == 0


def test_depth_reset_at_top_of_parse_after_error():
    # Python's Parser.parse() does not reset instance state broadly (pre-existing
    # hazard documented in the spec). The second parse on an error-state parser
    # short-circuits on the first iteration — but the top-of-parse `_depth = 0`
    # still runs, which is all this test verifies.
    parser = Parser()
    parser.parse("(((", raise_error=False)
    assert parser.errno != 0
    parser.parse("(a=1)", raise_error=False)
    assert parser._depth == 0


def test_max_depth_error_surfaces_without_raise():
    parser = Parser()
    parser.parse(_build_nested_query(129), raise_error=False)
    assert parser.errno == ERR_MAX_DEPTH_EXCEEDED
    assert "maximum nesting depth exceeded" in parser.error_text


def test_syntax_error_takes_precedence_over_depth():
    # `==` is a syntax error at char index 3 (position-wise, before enough
    # `(` chars to exceed max_depth=2). Parsing stops on the first error
    # encountered, so the depth error never fires even though the query
    # contains 9 `(` chars that would blow past the limit.
    parser = Parser()
    parser.max_depth = 2
    parser.parse("(a== (((((((((", raise_error=False)
    assert parser.errno != 0
    assert parser.errno != ERR_MAX_DEPTH_EXCEEDED


def test_capabilities_stub_signature():
    text = "a = b"
    baseline = ast_to_dict(parse(text).root)

    p1 = Parser()
    p1.parse(text)
    p2 = Parser(capabilities={})
    p2.parse(text)
    p3 = Parser()
    p3.parse(text, capabilities={})
    p4 = Parser(capabilities={"k": 1})
    p4.parse(text, capabilities={"k": 2})

    cases = [
        ("top_level_no_capabilities", parse(text).root),
        ("top_level_capabilities_none", parse(text, capabilities=None).root),
        ("top_level_capabilities_empty", parse(text, capabilities={}).root),
        (
            "top_level_capabilities_future_flag",
            parse(text, capabilities={"future_flag": True}).root,
        ),
        ("instance_no_caps_either_layer", p1.root),
        ("instance_caps_at_construction", p2.root),
        ("instance_caps_at_parse_call", p3.root),
        ("instance_caps_both_layers_distinct_values", p4.root),
    ]

    for name, root in cases:
        assert root is not None, f"{name}: root is None"
        got = ast_to_dict(root)
        assert got == baseline, f"{name}: AST mismatch\nbaseline={baseline}\ngot={got}"

    parser_instance = Parser()
    assert not hasattr(parser_instance, "_capabilities")
    assert "capabilities" not in vars(parser_instance)
    parser_instance_with_caps = Parser(capabilities={"x": 1})
    assert not hasattr(parser_instance_with_caps, "_capabilities")
    assert "capabilities" not in vars(parser_instance_with_caps)


# ---------------------------------------------------------------------------
# ParserError.error population (rich error objects)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "query,expected_errno",
    [
        ("", ERR_EMPTY_INPUT),
        ("a='unclosed", ERR_UNCLOSED_STRING),
        ("(a=1", ERR_UNMATCHED_PAREN_AT_EOF),
        ("a= ", ERR_UNEXPECTED_EOF),
        ("(" * 200 + "a=1" + ")" * 200, ERR_MAX_DEPTH_EXCEEDED),
    ],
)
def test_parser_error_payload(query: str, expected_errno: int) -> None:
    with pytest.raises(ParserError) as exc:
        parse(query)
    err = exc.value
    assert err.errno == expected_errno
    assert err.error is not None, f"errno={err.errno}: error is None"
    assert isinstance(err.error, ErrorEntry)
    assert err.error.code == err.errno
    assert err.error.name == CORE_PARSER_REGISTRY[expected_errno].name


def test_parser_error_unknown_errno_returns_none_error() -> None:
    # Decision 7: optional field — direct construction with a fake errno
    # that's not in the registry yields error=None (no raise).
    e = ParserError("bogus", 99999)
    assert e.errno == 99999
    assert e.error is None
