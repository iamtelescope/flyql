"""Transformer ABC and ArgSpec — uses :class:`flyql.flyql_type.Type` for
type-checking transformer chains."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any, ClassVar, List, Optional, Tuple

from flyql.flyql_type import Type

_SQL_ESCAPE_CHARS_MAP = {
    "\b": "\\b",
    "\f": "\\f",
    "\r": "\\r",
    "\n": "\\n",
    "\t": "\\t",
    "\0": "\\0",
    "\a": "\\a",
    "\v": "\\v",
    "\\": "\\\\",
    "'": "\\'",
}

# Characters that go into the literal as is for a dialect. PostgreSQL has no
# \a or \v escape, and an escape that StarRocks does not know would lose its
# backslash, so the value would change.
_SQL_RAW_CHARS = {
    "postgresql": "\a\v",
    "starrocks": "\a\v\f",
}


def sql_string_literal(dialect: str, value: Any) -> str:
    """Encode ``value`` as a SQL string literal for ``dialect``.

    Transformer arguments come from the query text, thus they are untrusted
    input. Each ``Transformer.sql()`` implementation must use this function
    (or an equivalent dialect-aware encoder) before it puts an argument into
    the SQL text.

    ClickHouse and StarRocks read backslash escapes in a plain ``'...'``
    literal. PostgreSQL reads them only in an escape-string literal
    (``E'...'``), so that prefix is added when the value needs an escape.
    """
    text = str(value)
    raw_chars = _SQL_RAW_CHARS.get(dialect, "")
    escaped = "".join(
        c if c in raw_chars else _SQL_ESCAPE_CHARS_MAP.get(c, c) for c in text
    )
    if dialect == "postgresql" and escaped != text:
        return f"E'{escaped}'"
    return f"'{escaped}'"


@dataclass(frozen=True)
class ArgSpec:
    type: Type
    required: bool = True


class Transformer(ABC):
    arg_schema: ClassVar[Tuple[ArgSpec, ...]] = ()
    description: ClassVar[str] = ""

    @property
    @abstractmethod
    def name(self) -> str: ...

    @property
    @abstractmethod
    def input_type(self) -> Type: ...

    @property
    @abstractmethod
    def output_type(self) -> Type: ...

    @abstractmethod
    def sql(
        self, dialect: str, column_ref: str, args: Optional[List[Any]] = None
    ) -> str: ...

    @abstractmethod
    def apply(self, value: Any, args: Optional[List[Any]] = None) -> Any: ...
