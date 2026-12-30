import pytest

from .helpers import bind_case, load_cases


@pytest.mark.parametrize("case", load_cases("bind_options"))
def test_bind_options(case):
    bind_case(case, allow_unused=case["allow_unused"])
