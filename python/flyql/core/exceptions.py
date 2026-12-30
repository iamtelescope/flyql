from typing import TYPE_CHECKING, Optional

if TYPE_CHECKING:
    from flyql.core.range import Range


class FlyqlError(Exception):
    def __init__(self, message: str) -> None:
        self.message = message
        super().__init__(message)


class KeyParseError(FlyqlError):
    """``errno`` is the parser error code, when the error has its own code."""

    def __init__(
        self, message: str, range: "Range", errno: Optional[int] = None
    ) -> None:
        super().__init__(message)
        self.range = range
        self.errno = errno
