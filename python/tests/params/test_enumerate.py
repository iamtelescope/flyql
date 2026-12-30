import pytest

from flyql import bind_params, parameters, parse

from .helpers import load_cases


@pytest.mark.parametrize("case", load_cases("enumerate"))
def test_enumerate(case):
    refs = parameters(
        parse(case["input"]).root, interpolate=case.get("interpolate", False)
    )
    assert [
        {"name": r.name, "positional": r.positional, "location": r.location}
        for r in refs
    ] == case["expected"]
    if "expected_ranges" in case:
        ranges = [[r.range.start, r.range.end] if r.range else None for r in refs]
        assert ranges == case["expected_ranges"]


def test_no_parameters_after_bind():
    root = parse("a|split($s) in $xs and b = $x and c in [$y]").root
    bind_params(root, {"s": ",", "xs": [1], "x": 1, "y": 2})
    assert not parameters(root)


def test_empty_tree():
    assert not parameters(None)
