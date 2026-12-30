import pytest

from flyql import FlyqlError, Parameter
from flyql.columns import bind_params, parameters, parse, serialize

from .helpers import load_cases

CAPABILITIES = {"transformers": True, "renderers": True}


@pytest.mark.parametrize("case", load_cases("columns_bind"))
def test_columns_bind(case):
    columns = parse(case["input"], capabilities=CAPABILITIES)
    options = {
        "allow_unused": case.get("allow_unused", False),
        "interpolate": case.get("interpolate", False),
    }
    if case["expected_result"] == "error":
        with pytest.raises(FlyqlError) as exc_info:
            bind_params(columns, case["params"], **options)
        assert case["expected_error_contains"] in str(exc_info.value)
        return
    assert bind_params(columns, case["params"], **options) is columns
    assert [column.as_dict() for column in columns] == case["expected_columns"]


def _refs(text, **options):
    return [
        (ref.name, ref.location, ref.range and (ref.range.start, ref.range.end))
        for ref in parameters(parse(text, capabilities=CAPABILITIES), **options)
    ]


def test_columns_parameters():
    text = "é|f($x, '${y}') as b|tag($1), c|f( ${z} )"
    assert _refs(text) == [
        ("x", "transformer_argument", (4, 6)),
        ("1", "renderer_argument", (25, 27)),
        ("z", "transformer_argument", (35, 39)),
    ]
    assert _refs(text, interpolate=True)[1] == ("y", "template", (9, 13))


def test_serialize_refuses_a_name_that_is_not_correct():
    for param in (
        Parameter("a-b", False),
        Parameter("a", True),
        Parameter("{a}", False),
    ):
        column = {"name": "c", "transformers": [{"name": "f", "arguments": [param]}]}
        with pytest.raises(ValueError, match="is not correct"):
            serialize([column])
