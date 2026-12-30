from dataclasses import dataclass
from typing import Any


@dataclass
class Parameter:
    name: str
    positional: bool


@dataclass(frozen=True)
class ColumnRef:
    """A value for bind_params: the name of a column, not a string."""

    name: str


class _UnsetType:
    """The type of ``Unset``. It has one instance."""

    _instance: Any = None

    def __new__(cls) -> "_UnsetType":
        if cls._instance is None:
            cls._instance = super().__new__(cls)
        return cls._instance  # type: ignore[no-any-return]

    def __repr__(self) -> str:
        return "Unset"

    def __copy__(self) -> "_UnsetType":
        return self

    def __deepcopy__(self, memo: Any) -> "_UnsetType":
        return self

    def __reduce__(self) -> str:
        return "Unset"


# A value for bind_params: the parameter has no value, and its condition must
# not filter. It is not None, which is the value null.
Unset = _UnsetType()


def is_parameter_name_char(char: str) -> bool:
    """Report if ``char`` can be in the name of a parameter: an ASCII letter,
    an ASCII digit or ``_``."""
    return char.isascii() and (char.isalnum() or char == "_")
