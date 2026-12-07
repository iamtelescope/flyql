from typing import Optional

from flyql.core.range import Range
from flyql.errors_generated import ErrorEntry


class ParserError(Exception):
    def __init__(
        self,
        message: str,
        errno: int,
        error: Optional[ErrorEntry] = None,
        range: Optional[Range] = None,
    ):
        self.message = message
        self.errno = errno
        self.error = error
        # Position of the error in the columns expression, in code points,
        # the same unit as the range of a query parse error.
        self.range = range
        super().__init__(self.message)

    def __str__(self) -> str:
        return self.message

    def __repr__(self) -> str:
        return str(self)
