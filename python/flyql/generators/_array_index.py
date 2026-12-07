"""The array index rule that the three SQL generators share.

The rule is in ``flyql.core.array_index``; the matcher uses it too.
"""

from flyql.core.array_index import parse_array_index, parse_canonical_index

__all__ = ["parse_array_index", "parse_canonical_index"]
