"""The array index rule that the matcher and the SQL generators share."""

import re

# An array index in a key is 1 to 9 ASCII digits: no sign, no space, no
# underscore, no digit of another script. JavaScript and Go use the same rule.
_ARRAY_INDEX_PATTERN = re.compile(r"[0-9]{1,9}")


def parse_array_index(text: str) -> int:
    """Return the index, or raise ValueError if the text is not a valid index."""
    if not isinstance(text, str) or _ARRAY_INDEX_PATTERN.fullmatch(text) is None:
        raise ValueError(f"invalid array index: {text}")
    return int(text)


def parse_canonical_index(text: str) -> int:
    """parse_array_index without leading zeros: "7" is an index, "007" is not.

    A JSON path uses it, because there "007" is a key.
    """
    index = parse_array_index(text)
    if len(text) > 1 and text[0] == "0":
        raise ValueError(f"invalid index: {text}")
    return index
