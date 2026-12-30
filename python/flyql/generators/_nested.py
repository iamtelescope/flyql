"""Nested columns for the SQL generators.

A column with children is a group: it has no SQL of its own, and each child
is a full column (identifier, type, values, children of its own). A key is
resolved against the tree segment by segment: ``subject.kind`` is the child
``kind`` of the column ``subject``. The segments that remain after a leaf are
a path inside that leaf, by the type of the leaf, as for a top-level column.

The generator code works on a flat column map and reads the first key segment
as the column name. Two functions adapt nested columns to it:

- :func:`expand_columns` adds each nested column to the map under its dotted
  path (``"subject.kind"``).
- :func:`resolve_nested_key` rewrites a key so that its first segment is the
  dotted path of the leaf.

A map with no nested column and a key on a flat column pass through
unchanged.

The three dialects share this module. A child is found by ``match_name``,
which is the name of the definition: the ClickHouse ``Column.name`` is the
escaped SQL identifier, which is different for a name that needs backticks.
"""

import copy
from typing import Any, Dict, List, Mapping, Protocol, TypeVar

from flyql.core.exceptions import FlyqlError
from flyql.core.expression import Expression

# Joins the names of a nested column path into the key under which
# expand_columns registers the column.
NESTED_PATH_SEPARATOR = "."


class _NestedColumn(Protocol):
    match_name: str
    children: List[Any]


C = TypeVar("C", bound=_NestedColumn)


def _children(column: Any) -> List[Any]:
    # A column map can hold an object that is not a dialect Column (None, a
    # test double). Such an object has no children.
    children = getattr(column, "children", None)
    return children if isinstance(children, list) else []


def expand_columns(columns: Mapping[str, C]) -> Mapping[str, C]:
    """Return a column map that also has each nested column under its dotted
    path.

    The result is the input map if no column has children, so a flat schema
    has no cost. The input map does not change. A key that is already in the
    input map is kept: an explicit entry wins.
    """
    if not any(_children(column) for column in columns.values()):
        return columns
    expanded: Dict[str, C] = dict(columns)
    for name, column in columns.items():
        _add_nested_columns(expanded, columns, name, column)
    return expanded


def _add_nested_columns(
    expanded: Dict[str, Any], explicit: Mapping[str, Any], path: str, column: Any
) -> None:
    for child in _children(column):
        child_path = path + NESTED_PATH_SEPARATOR + child.match_name
        if child_path not in explicit:
            expanded[child_path] = child
        _add_nested_columns(expanded, explicit, child_path, child)


def has_children(column: Any) -> bool:
    """Tell if a column is a group of nested columns."""
    return bool(_children(column))


def column_has_children_error(path: str, column: Any) -> FlyqlError:
    """The error for a key that stops at a column that has children. It
    lists the children in definition order."""
    names = ", ".join(child.match_name for child in _children(column))
    return FlyqlError(f"{path} has columns of its own: {names}")


def longest_prefix(segments: List[str], columns: Mapping[str, Any]) -> int:
    """Return the largest number of segments that the name of a column can
    have. A long path does not need a check of each of its prefixes."""
    if len(segments) <= 8:
        return len(segments)
    # A segment can have a dot in it, so a name can have less segments.
    dots = max((name.count(NESTED_PATH_SEPARATOR) for name in columns), default=0)
    return min(len(segments), dots + 1)


def group_column_error(segments: List[str], matched: int, column: Any) -> FlyqlError:
    """The error for a key whose longest match in the column map is a group.

    A group has no SQL of its own. The segments after it must name a child,
    and the longest match found none. ``matched`` is the number of segments
    that name the group.
    """
    if matched == len(segments):
        return column_has_children_error(
            NESTED_PATH_SEPARATOR.join(segments[:matched]), column
        )
    return FlyqlError(
        f"unknown column: {NESTED_PATH_SEPARATOR.join(segments[: matched + 1])}"
    )


def resolve_nested_key(
    expression: Expression, columns: Mapping[str, Any]
) -> Expression:
    """Resolve the key of an expression against the column tree.

    If the first segment names a column with children, the function walks
    the children while the next segment names a child, and returns a copy of
    the expression whose key starts with the dotted path of the column that
    it reached. ``columns`` must come from :func:`expand_columns`, so that
    the dotted path is in the map.

    The result is the expression itself if the first segment names a flat
    column or no column (the caller reports an unknown column). The
    expression of the caller does not change.
    """
    segments = expression.key.segments
    if not segments:
        return expression
    column = columns.get(segments[0])
    if not _children(column):
        return expression

    path = segments[0]
    consumed = 1
    while _children(column):
        if consumed == len(segments):
            raise column_has_children_error(path, column)
        child = _find_child(column, segments[consumed])
        if child is None:
            raise FlyqlError(
                f"unknown column: {path}{NESTED_PATH_SEPARATOR}{segments[consumed]}"
            )
        path += NESTED_PATH_SEPARATOR + child.match_name
        column = child
        consumed += 1

    # The AST belongs to the caller, so the new key goes on a copy.
    key = copy.copy(expression.key)
    key.segments = [path] + segments[consumed:]
    # Key keeps this flag as data. The checks that depend on "the key has a
    # path" read it, so it must agree with the new segments.
    key.is_segmented = len(key.segments) > 1
    quoted = expression.key.quoted_segments
    if len(quoted) >= consumed:
        key.quoted_segments = [False] + quoted[consumed:]
    resolved = copy.copy(expression)
    resolved.key = key
    return resolved


def _find_child(column: Any, name: str) -> Any:
    # Child names match with exact case, as the names in the column map do.
    for child in _children(column):
        if child.match_name == name:
            return child
    return None
