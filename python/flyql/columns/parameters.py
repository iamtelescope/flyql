"""Parameters in the arguments of transformers and renderers of a column list."""

import re
from typing import Any, Dict, List, Optional, Sequence, Tuple

from flyql.bind import ParameterBinder, ParameterCollector, ParameterRef
from flyql.core.parameter import Parameter
from flyql.errors_generated import (
    COLUMNS_ERR_INVALID_PARAMETER_NAME,
    COLUMNS_ERR_UNCLOSED_PARAMETER_BRACE,
)
from flyql.template import ModifierRegistry

from .column import ParsedColumn

_NAME_RE = re.compile("[A-Za-z_][A-Za-z0-9_]*")
_INDEX_RE = re.compile("[0-9]+")


def parse_parameter(text: str) -> Tuple[Optional[Parameter], str, int]:
    """Read ``$name``, ``${name}`` or ``$1``. Return the parameter, or the
    message and the code of the error."""
    name = text[1:]
    if name.startswith("{"):
        if "}" not in name:
            return (
                None,
                "unclosed parameter brace",
                COLUMNS_ERR_UNCLOSED_PARAMETER_BRACE,
            )
        if not name.endswith("}"):
            return None, "invalid parameter name", COLUMNS_ERR_INVALID_PARAMETER_NAME
        name = name[1:-1]
    message = "invalid parameter name"
    if _NAME_RE.fullmatch(name):
        return Parameter(name=name, positional=False), "", 0
    if _INDEX_RE.fullmatch(name):
        if name.strip("0"):
            return Parameter(name=name, positional=True), "", 0
        message = "positional parameters are 1-indexed"
    elif not name:
        message = "empty parameter name"
    return None, message, COLUMNS_ERR_INVALID_PARAMETER_NAME


def parameters(
    columns: Sequence[ParsedColumn], *, interpolate: bool = False
) -> List[ParameterRef]:
    """Return the parameters of a parsed column list, from left to right.

    The location is ``transformer_argument`` or ``renderer_argument``. With
    ``interpolate``, the result also has the references in the quoted strings,
    with the location ``template``.
    """
    collector = ParameterCollector(interpolate)
    for column in columns:
        for i, step in enumerate(column.transformers):
            collector.add_arguments(
                step["arguments"],
                _argument_ranges(column.transformer_ranges, i),
                step.get("quoted_arguments"),
                "transformer_argument",
            )
        for i, step in enumerate(column.renderers):
            collector.add_arguments(
                step["arguments"],
                _argument_ranges(column.renderer_ranges, i),
                step.get("quoted_arguments"),
                "renderer_argument",
            )
    return collector.refs


def _argument_ranges(ranges: Optional[List[Dict[str, Any]]], index: int) -> Any:
    if ranges is None or index >= len(ranges):
        return None
    return ranges[index].get("argument_ranges")


def bind_params(
    columns: List[ParsedColumn],
    params: Dict[str, Any],
    *,
    allow_unused: bool = False,
    interpolate: bool = False,
    modifiers: Optional[ModifierRegistry] = None,
) -> List[ParsedColumn]:
    """Put values in the place of the parameters of a parsed column list.

    It changes the columns in place and returns them. The options are the
    options of ``flyql.bind_params``. A value must be a string or a
    number. The text of a template gets no escaping.

    Raises ``FlyqlError`` for the same causes as ``flyql.bind_params``.
    """
    binder = ParameterBinder(params, interpolate, modifiers)
    for column in columns:
        for step in column.transformers:
            binder.bind_arguments(
                "transformer", step["arguments"], step.get("quoted_arguments")
            )
        for step in column.renderers:
            binder.bind_arguments(
                "renderer", step["arguments"], step.get("quoted_arguments")
            )
    binder.finish(allow_unused)
    return columns
