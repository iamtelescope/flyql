"""Templates in quoted strings: ``${name}``, ``${name:modifier}`` and ``$$``.

The parser does not know templates: for the parser, a string is a string.
``bind_params(..., interpolate=True)`` reads them in the parsed tree.
"""

import re
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional, Union

from flyql.core.constants import Operator
from flyql.core.exceptions import FlyqlError

_NAME = "[A-Za-z_][A-Za-z0-9_]*"
_NAME_RE = re.compile(_NAME)
_REFERENCE_RE = re.compile(f"({_NAME})(?::({_NAME}))?")

_REGEX_OPERATORS = (Operator.REGEX.value, Operator.NOT_REGEX.value)
_LIKE_OPERATORS = (
    Operator.LIKE.value,
    Operator.NOT_LIKE.value,
    Operator.ILIKE.value,
    Operator.NOT_ILIKE.value,
)
_REGEX_SPECIAL_RE = re.compile(r"[\\.+*?()\[\]{}|^$]")
_LIKE_SPECIAL_RE = re.compile(r"[%_]")


@dataclass(frozen=True)
class TemplateReference:
    """``${name}`` or ``${name:modifier}`` in a string. ``start`` and ``end``
    are its position in the string."""

    name: str
    modifier: Optional[str]
    start: int
    end: int


@dataclass(frozen=True)
class TemplateError:
    """A part of a string that is not a correct template."""

    message: str


TemplatePart = Union[str, TemplateReference, TemplateError]


def scan_template(text: str) -> List[TemplatePart]:
    """Split a string into its text, its references and its errors."""
    parts: List[TemplatePart] = []
    literal = ""
    pos = 0
    while pos < len(text):
        dollar = text.find("$", pos)
        if dollar == -1:
            break
        literal += text[pos:dollar]
        pos = dollar + 1
        if text.startswith("$", pos):
            literal += "$"
            pos += 1
            continue
        part: TemplatePart
        if text.startswith("{", pos):
            close = text.find("}", pos)
            if close == -1:
                part = TemplateError("unclosed ${ in string template")
                pos = len(text)
            else:
                match = _REFERENCE_RE.fullmatch(text, pos + 1, close)
                pos = close + 1
                part = (
                    TemplateReference(match[1], match[2], dollar, pos)
                    if match
                    else TemplateError(
                        f"invalid template reference: {text[dollar:pos]}"
                    )
                )
        else:
            match = _NAME_RE.match(text, pos)
            if match is None:
                literal += "$"
                continue
            pos = match.end()
            name = match[0]
            part = TemplateError(
                f"bare ${name} in string: write ${{{name}}} or $${name}"
            )
        if literal:
            parts.append(literal)
            literal = ""
        parts.append(part)
    literal += text[pos:]
    if literal:
        parts.append(literal)
    return parts


def escape_for_operator(text: str, operator: Optional[str]) -> str:
    """Escape ``text`` so that the pattern of the operator reads it as text.

    In a LIKE pattern a backslash escapes only ``%`` and ``_``, and all other
    backslashes are text, so a backslash gets no escape.
    """
    if operator in _REGEX_OPERATORS:
        return _REGEX_SPECIAL_RE.sub(r"\\\g<0>", text)
    if operator in _LIKE_OPERATORS:
        return _LIKE_SPECIAL_RE.sub(r"\\\g<0>", text)
    return text


@dataclass(frozen=True)
class Modifier:
    """How ``${value:name}`` writes a value into a string.

    ``apply`` gets the value as the host gave it (it can be a list) and
    returns a string. When ``raw`` is False, the result is escaped for the
    operator of the condition. When it is True, the result goes into the
    string as it is: the modifier must do the escaping.
    """

    name: str
    raw: bool
    apply: Callable[[Any], str]


# The value goes into the string with no escaping. Only a string is correct.
RAW_MODIFIER = Modifier("raw", True, lambda value: value)


class ModifierRegistry:
    """The modifiers that a template can use."""

    def __init__(self) -> None:
        self._modifiers: Dict[str, Modifier] = {}

    def get(self, name: str) -> Optional[Modifier]:
        return self._modifiers.get(name)

    def register(self, modifier: Modifier) -> None:
        if _NAME_RE.fullmatch(modifier.name) is None:
            raise ValueError(f"invalid modifier name: '{modifier.name}'")
        if modifier.name in self._modifiers:
            raise ValueError(f"Modifier '{modifier.name}' is already registered")
        self._modifiers[modifier.name] = modifier

    def names(self) -> List[str]:
        return list(self._modifiers.keys())


def default_modifier_registry() -> ModifierRegistry:
    """Return a new registry with the built-in modifier ``raw``."""
    registry = ModifierRegistry()
    registry.register(RAW_MODIFIER)
    return registry


# The limits of one bind. A short template can repeat a long value many times.
MAX_TEMPLATE_REFERENCES = 1000
MAX_TEMPLATE_TEXT = 1_000_000


# The positions in a regular expression. Only in _TEXT and after "(" is an
# escaped value text: in all other positions it changes the expression.
_TEXT = "text"
_ESCAPE = "escape"  # after a backslash
_NUMBER = "number"  # \1, \012: a digit after it is a part of it
_HEX = "hex"  # \x41
_PROPERTY = "property"  # \p, before the name
_CONTROL = "control"  # \c, before the letter
_NAME_BRACE = "name brace"  # \x{41}, \p{Greek}
_QUOTE = "quote"  # \Q...\E
_QUOTE_ESCAPE = "quote escape"
_REPEAT = "repeat"  # {2,3}
_PAREN = "paren"  # after "("
_EMPTY_PAREN = "empty paren"  # after "(" and an empty value
_GROUP = "group"  # (?i), (?:
_GROUP_NAME = "group name"  # (?P<name>, (?<name>
# After (?x) and other options of PostgreSQL that change the syntax. The
# position stays to the end of the pattern.
_OPTIONS = "options"
_COMMENT = "comment"  # (?#...)
_CLASS_START = "class start"  # after "["
_CLASS_FIRST = "class first"  # after "[^"
_CLASS = "class"
_CLASS_ESCAPE = "class escape"
_CLASS_BRACKET = "class bracket"  # after "[" in a class
_CLASS_NAME = "class name"  # [:alpha:]
_CLASS_NAME_END = "class name end"
# After "[." or "[=" in a class. For RE2 this is text and for PostgreSQL it is
# not, so the end of the class is not known. The position stays to the end.
_CLASS_COLLATION = "class collation"

_INSIDE_ERROR = (
    "a template value cannot be inside [...], {...}, (?...) "
    "or an escape sequence of the regex"
)

_DIGITS = "0123456789"
_HEX_DIGITS = "0123456789abcdefABCDEF"
_AFTER_TEXT = {"\\": _ESCAPE, "[": _CLASS_START, "{": _REPEAT, "(": _PAREN}
_AFTER_ESCAPE = {
    **dict.fromkeys(_DIGITS, _NUMBER),
    **dict.fromkeys("xuU", _HEX),
    **dict.fromkeys("pP", _PROPERTY),
    "c": _CONTROL,
    "Q": _QUOTE,
}
_AFTER_CLASS = {"]": _TEXT, "\\": _CLASS_ESCAPE, "[": _CLASS_BRACKET}


def _next_regex_state(  # pylint: disable=too-many-return-statements,too-many-branches
    state: str, char: str
) -> str:
    """Return the position after ``char``. The rules are for RE2 and for
    PostgreSQL together: where they are different, the position is not text."""
    if state == _ESCAPE:
        return _AFTER_ESCAPE.get(char, _TEXT)
    if state in (_PROPERTY, _CONTROL):
        return _NAME_BRACE if state == _PROPERTY and char == "{" else _TEXT
    if state == _NAME_BRACE:
        return _TEXT if char == "}" else state
    if state in (_QUOTE, _QUOTE_ESCAPE):
        if char == "\\":
            return _QUOTE_ESCAPE
        return _TEXT if state == _QUOTE_ESCAPE and char == "E" else _QUOTE
    if state in (_OPTIONS, _CLASS_COLLATION):
        return state
    if state == _GROUP and char in "beqx":
        return _OPTIONS
    if state == _GROUP and char in "P<":
        return _GROUP_NAME
    if state in (_GROUP, _GROUP_NAME):
        if state == _GROUP and char == "#":
            return _COMMENT
        return _TEXT if char in ":=!>)" else state
    if state == _COMMENT:
        return _TEXT if char == ")" else state
    if state == _CLASS_ESCAPE:
        return _CLASS
    if state == _CLASS_START and char == "^":
        return _CLASS_FIRST
    if state in (_CLASS_START, _CLASS_FIRST) and char == "]":
        return _CLASS
    if state == _CLASS_BRACKET and char in ":.=":
        return _CLASS_NAME if char == ":" else _CLASS_COLLATION
    if state in (_CLASS_NAME, _CLASS_NAME_END):
        if state == _CLASS_NAME_END and char == "]":
            return _CLASS
        return _CLASS_NAME_END if char == ":" else _CLASS_NAME
    if state in (_CLASS_START, _CLASS_FIRST, _CLASS, _CLASS_BRACKET):
        return _AFTER_CLASS.get(char, _CLASS)
    if state == _HEX and char == "{":
        return _NAME_BRACE
    if (
        (state == _NUMBER and char in _DIGITS)
        or (state == _HEX and char in _HEX_DIGITS)
        or (state == _REPEAT and char in _DIGITS + ",")
    ):
        return state
    if state == _PAREN and char == "?":
        return _GROUP
    return _AFTER_TEXT.get(char, _TEXT)


class TemplateWriter:
    """Builds the text of one template. It knows the position in the pattern,
    so that it does not read the text again for each reference."""

    def __init__(self, operator: Optional[str]) -> None:
        self._operator = operator
        self._pieces: List[str] = []
        self._last = ""
        self._regex_state = _TEXT

    def write(self, piece: str) -> None:
        """Add a piece of the pattern."""
        if not piece:
            return
        if (
            self._operator in _LIKE_OPERATORS
            and self._last == "\\"
            and piece[0] in "%_"
        ):
            # A LIKE pattern has no form for the text "\" before a wildcard.
            raise FlyqlError("a backslash before a wildcard changes the like pattern")
        if self._regex_state == _EMPTY_PAREN and piece[0] == "?":
            # The empty value would make "(?" of "(${v}?".
            raise FlyqlError(_INSIDE_ERROR)
        if self._operator in _REGEX_OPERATORS:
            for char in piece:
                self._regex_state = _next_regex_state(self._regex_state, char)
        self._pieces.append(piece)
        self._last = piece[-1]

    def write_value(self, text: str) -> str:
        """Escape a value for the operator and add it. Return the added text."""
        if self._regex_state == _ESCAPE:
            # A second backslash changes the meaning of the escaped value.
            raise FlyqlError("a backslash before a template value changes the regex")
        if self._regex_state == _OPTIONS:
            raise FlyqlError(
                "a template value cannot be used with the regex options b, e, q and x"
            )
        if self._regex_state not in (_TEXT, _PAREN, _EMPTY_PAREN):
            raise FlyqlError(_INSIDE_ERROR)
        piece = escape_for_operator(text, self._operator)
        self.write(piece)
        if not piece and self._regex_state == _PAREN:
            self._regex_state = _EMPTY_PAREN
        return piece

    def text(self) -> str:
        return "".join(self._pieces)


def write_reference(
    writer: TemplateWriter,
    reference: TemplateReference,
    value: Any,
    registry: ModifierRegistry,
) -> str:
    """Add the text that replaces a reference, and return it."""
    modifier: Optional[Modifier] = None
    if reference.modifier is not None:
        modifier = registry.get(reference.modifier)
        if modifier is None:
            raise FlyqlError(f"unknown template modifier: {reference.modifier}")
    if modifier is None or modifier is RAW_MODIFIER:
        if not isinstance(value, str):
            raise FlyqlError(f"template value must be a string: ${reference.name}")
        text = value
    else:
        text = modifier.apply(value)
        if not isinstance(text, str):
            raise FlyqlError(f"template modifier must return a string: {modifier.name}")
    if modifier is not None and modifier.raw:
        writer.write(text)
        return text
    return writer.write_value(text)
