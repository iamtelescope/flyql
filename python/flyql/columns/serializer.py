"""Serializer of a columns expression: parsed columns to text."""

import math
from typing import Any, Dict, Iterable, List, Mapping, Optional, Union

from flyql.core.exceptions import KeyParseError
from flyql.core.key import format_key, parse_key
from flyql.core.parameter import Parameter

from .column import ParsedColumn
from .parameters import parse_parameter

# The characters that the parser reads from a backslash pair. A newline with
# no escape is not part of the text for the parser.
_ESCAPES = {
    "\\": "\\\\",
    "\b": "\\b",
    "\f": "\\f",
    "\n": "\\n",
    "\r": "\\r",
    "\t": "\\t",
    "\v": "\\v",
}

# The characters of a name or an alias that are not letters or digits.
_NAME_PUNCTUATION = frozenset("_-.:/'\"\\@")


def _escape_text(value: str, quote: str = "") -> str:
    parts: List[str] = []
    for char in value:
        if char in _ESCAPES:
            parts.append(_ESCAPES[char])
        elif quote and char == quote:
            parts.append("\\" + char)
        else:
            parts.append(char)
    return "".join(parts)


def _is_bare_argument(value: str) -> bool:
    """Return True if the parser reads value, with no quotes, as the same string."""
    if not value or any(char in value for char in ",()"):
        return False
    if value[0] in (" ", "'", '"', "$"):
        return False
    try:
        float(value)
    except ValueError:
        return True
    return False


def _serialize_string_argument(value: str) -> str:
    # A string that ends with a backslash cannot be in quotes: the parser
    # reads the closing quote after a backslash as text.
    if value.endswith("\\"):
        if _is_bare_argument(value):
            return _escape_text(value)
        raise ValueError(
            f"string {value!r} ends with a backslash and cannot be written as an argument"
        )
    quote = '"' if "'" in value else "'"
    return quote + _escape_text(value, quote) + quote


def _serialize_parameter(name: Any, positional: Any) -> str:
    text = f"${name}"
    if parse_parameter(text)[0] != Parameter(name, positional):
        raise ValueError(f"parameter name {name!r} is not correct")
    return text


def _serialize_argument(value: Any) -> str:
    if isinstance(value, Parameter):
        return _serialize_parameter(value.name, value.positional)
    if isinstance(value, Mapping) and value.keys() == {"name", "positional"}:
        return _serialize_parameter(value["name"], value["positional"])
    if isinstance(value, str):
        return _serialize_string_argument(value)
    if isinstance(value, bool):
        raise ValueError("value of type bool is not a string or a number")
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError("number is not finite")
        return repr(value)
    raise ValueError(
        f"value of type {type(value).__name__} is not a string or a number"
    )


def _serialize_step(kind: str, step: Mapping[str, Any]) -> str:
    name = step.get("name") or ""
    if not name:
        raise ValueError(f"{kind} has no name")
    for char in name:
        if char != "_" and not char.isalnum():
            raise ValueError(
                f"{kind} name {name!r} has the character {char!r} that is not permitted"
            )
    arguments = step.get("arguments") or []
    if not arguments:
        return str(name)
    parts: List[str] = []
    for index, argument in enumerate(arguments):
        try:
            parts.append(_serialize_argument(argument))
        except ValueError as exc:
            raise ValueError(f"{kind} {name}: argument {index + 1}: {exc}") from exc
    return f"{name}({', '.join(parts)})"


def _check_alias(alias: str) -> None:
    if alias.startswith(" ") or alias.endswith(" "):
        raise ValueError(f"alias {alias!r} starts or ends with a space")
    for char in alias:
        if char != " " and not char.isalnum() and char not in _NAME_PUNCTUATION:
            raise ValueError(
                f"alias {alias!r} has the character {char!r} that is not permitted"
            )


def _serialize_name(name: str, segments: Optional[List[str]]) -> str:
    if name:
        if not segments:
            return name
        try:
            if parse_key(name).segments == list(segments):
                return name
        except KeyParseError:
            pass
    if not segments:
        raise ValueError("column has no name")
    return format_key(list(segments))


def _serialize_column(column: Union[ParsedColumn, Mapping[str, Any]]) -> str:
    if isinstance(column, ParsedColumn):
        name = column.name
        segments = column.key.segments if column.key else None
        transformers: Iterable[Mapping[str, Any]] = column.transformers or []
        alias = column.alias
        renderers: Iterable[Mapping[str, Any]] = column.renderers or []
    else:
        name = column.get("name") or ""
        segments = column.get("segments")
        transformers = column.get("transformers") or []
        alias = column.get("alias")
        renderers = column.get("renderers") or []

    text = _serialize_name(name, segments)
    for transformer in transformers:
        text += "|" + _serialize_step("transformer", transformer)
    if alias:
        _check_alias(alias)
        text += " as " + _escape_text(alias)
    for renderer in renderers:
        if not alias:
            raise ValueError("renderers require an alias")
        text += "|" + _serialize_step("renderer", renderer)
    return text


def serialize(columns: Iterable[Union[ParsedColumn, Dict[str, Any]]]) -> str:
    """Return the text of a columns expression for the given columns.

    It is the inverse of ``parse``: the result parses back to columns with the
    same name segments, transformers, alias and renderers. A column is a
    ``ParsedColumn`` or a plain dict with the keys of ``ParsedColumn.as_dict``
    (``name`` or ``segments``, ``transformers``, ``alias``, ``renderers``).

    The name of a column is its ``name`` when that name parses to its
    segments, or when there are no segments. In all other cases the name is
    built from the segments, and each segment gets quotes when it needs them.
    A string argument is put in quotes. A number argument is written as a
    number, and a ``Parameter`` as ``$name``.

    Raises ``ValueError`` for a column that no columns expression can give.
    """
    parts: List[str] = []
    for index, column in enumerate(columns):
        try:
            parts.append(_serialize_column(column))
        except ValueError as exc:
            raise ValueError(f"column {index}: {exc}") from exc
    return ", ".join(parts)
