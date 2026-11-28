"""Text of a token that a parser collects one character at a time.

``self.text += char`` on an instance attribute copies the full string on each
character in CPython, so a token of N characters costs N*N/2 character copies.
``TokenBuffer`` keeps the pieces in a list and joins them only when the text
is read, so the cost is linear.

Use it as a class attribute. The attribute reads and assigns as a ``str``::

    class Parser:
        value = TokenBuffer()

        def __init__(self) -> None:
            self.value = ""

        def extend_value(self, char: str) -> None:
            Parser.value.append(self, char)

Do not read the attribute on each character of a long token: a read joins the
pieces. Read it when the token is complete.
"""

from typing import Any, List, Optional, overload


class TokenBuffer:
    __slots__ = ("_slot",)

    def __init__(self) -> None:
        # __set_name__ gives the real value when the class body is complete.
        self._slot = ""

    def __set_name__(self, owner: type, name: str) -> None:
        self._slot = "_token_buffer_" + name.lstrip("_")

    @overload
    def __get__(self, obj: None, objtype: Optional[type] = None) -> "TokenBuffer": ...

    @overload
    def __get__(self, obj: object, objtype: Optional[type] = None) -> str: ...

    def __get__(self, obj: Any, objtype: Optional[type] = None) -> Any:
        if obj is None:
            return self
        parts: List[str] = obj.__dict__[self._slot]
        if not parts:
            return ""
        if len(parts) > 1:
            parts[:] = ["".join(parts)]
        return parts[0]

    def __set__(self, obj: Any, value: str) -> None:
        obj.__dict__[self._slot] = [value] if value else []

    def append(self, obj: Any, text: str) -> None:
        """Add ``text`` to the end of the token in constant time."""
        obj.__dict__[self._slot].append(text)

    def is_empty(self, obj: Any) -> bool:
        """Return True if the token has no text. Does not join the pieces."""
        return not obj.__dict__[self._slot]
