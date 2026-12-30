"""Parameter binding for FlyQL ASTs.

`bind_params()` walks a parsed AST and substitutes parameter placeholders with
concrete values. Parameters can appear in:

  - Expression values:        `status=$code`
  - IN-list values:           `status in [$x, $y]`
  - Function arguments:       `created=ago($duration)`
  - Whole IN lists:           `status in $codes`
  - Transformer arguments:    `key|transform($arg)=value`
  - Quoted strings, only with `interpolate`: `message like "%${text}%"`

bind_params() mutates the AST in place and returns the same Node.
parameters() lists the parameters of an AST.
"""

import math
import re
import sys
from dataclasses import dataclass
from typing import Any, Dict, List, Literal, Optional, Sequence, Set, Tuple, Union

from flyql.core.constants import BoolOperator, Operator
from flyql.core.exceptions import FlyqlError
from flyql.core.expression import (
    Duration,
    Expression,
    FunctionCall,
    validate_duration,
    validate_durations,
)
from flyql.core.key import parse_key
from flyql.core.parameter import ColumnRef, Parameter, Unset
from flyql.core.range import Range
from flyql.core.tree import Node
from flyql.literal import LiteralKind
from flyql.template import (
    MAX_TEMPLATE_REFERENCES,
    MAX_TEMPLATE_TEXT,
    ModifierRegistry,
    TemplateError,
    TemplateReference,
    TemplateWriter,
    default_modifier_registry,
    scan_template,
    write_reference,
)

# The limits of one bind. A short query can use a long list or a long text many
# times.
MAX_LIST_ITEMS = 100_000
MAX_VALUE_TEXT = 10_000_000

INT64_MIN = -(2**63)
INT64_MAX = 2**63 - 1

_DURATION_UNITS = ("s", "m", "h", "d", "w")
_DURATION_NUMBER_RE = re.compile(r"-?[0-9]{1,9}")


def _value_type_for(value: Any) -> LiteralKind:
    """Map a Python value to its FlyQL LiteralKind. Raises on unsupported."""
    if value is None:
        return LiteralKind.NULL
    if isinstance(value, bool):
        return LiteralKind.BOOLEAN
    if isinstance(value, int):
        if INT64_MIN <= value <= INT64_MAX:
            return LiteralKind.INTEGER
        return LiteralKind.BIGINT
    if isinstance(value, float):
        return LiteralKind.FLOAT
    if isinstance(value, str):
        return LiteralKind.STRING
    raise FlyqlError(f"unsupported parameter value type: {type(value).__name__}")


def _column_name(ref: ColumnRef) -> str:
    """Return the name of a column reference. It must be a correct name with
    no transformers."""
    error = FlyqlError(f"invalid column reference: {ref.name}")
    if not isinstance(ref.name, str):
        raise error
    try:
        key = parse_key(ref.name)
    except FlyqlError as err:
        raise error from err
    if not key.segments or "" in key.segments or key.transformers:
        raise error
    return ref.name


def _typed_value(value: Any) -> Tuple[Any, LiteralKind]:
    """Return a bound value and its kind, as the parser gives them."""
    if isinstance(value, ColumnRef):
        return _column_name(value), LiteralKind.COLUMN
    return value, _value_type_for(value)


def _bind_unset(expr: Expression) -> None:
    """Mark the condition as "no filter". ``_remove_unset`` removes it."""
    expr.value = True
    expr.value_type = LiteralKind.CONSTANT
    expr.values = None
    expr.values_types = None


def _without_unset(node: Optional[Node]) -> Optional[Node]:
    """Return the node without the conditions that are "no filter", or None
    when nothing stays."""
    if node is None:
        return None
    if node.expression is not None:
        unset = node.expression.value_type == LiteralKind.CONSTANT
        return None if unset else node
    left, right = _without_unset(node.left), _without_unset(node.right)
    if left is not None and right is not None:
        node.left, node.right = left, right
        return node
    only = left if left is not None else right
    if only is not None and node.negated:
        only.negated = not only.negated
        # The caller can have a reference to this node: keep its meaning.
        node.negated = False
    return only


def _first_leaf(node: Node) -> Node:
    child = node.left if node.left is not None else node.right
    return node if child is None else _first_leaf(child)


def _remove_unset(root: Node) -> None:
    """Remove the conditions that are "no filter", as if the query did not have
    them. When nothing stays, the query is one constant that is true."""
    if root.expression is not None:
        if root.expression.value_type == LiteralKind.CONSTANT:
            root.negated = False
        return
    leaf = _first_leaf(root)
    left, right = _without_unset(root.left), _without_unset(root.right)
    if left is not None and right is not None:
        root.left, root.right = left, right
        return
    only = left if left is not None else right
    if only is None:
        leaf.negated = False
        root.negated = False
        only = leaf
    # The same form as the parser gives for the query without the conditions.
    if only.expression is None and not only.negated:
        root.left, root.right = only.left, only.right
        root.bool_operator = only.bool_operator
        root.bool_operator_range = only.bool_operator_range
        return
    is_leaf = only.expression is not None
    root.left, root.right = (only, None) if is_leaf else (None, only)
    root.bool_operator = BoolOperator.AND.value
    root.bool_operator_range = None


def _refuse_unset_element(value: Any, name: str) -> None:
    if value is Unset:
        raise FlyqlError(f"Unset is allowed only as the whole value: ${name}")


def _refuse_marker(value: Any, name: str) -> None:
    """Raise for a value that is correct only as the value of a condition."""
    if value is Unset:
        raise FlyqlError(f"Unset is not allowed here: ${name}")
    if isinstance(value, ColumnRef):
        raise FlyqlError(f"ColumnRef is not allowed here: ${name}")


def _parse_duration(value: str) -> Duration:
    """Parse a string like '5m' or '1h' into a Duration."""
    if not value or len(value) < 2:
        raise FlyqlError(f"invalid duration value: {value!r}")
    unit = value[-1]
    if unit not in _DURATION_UNITS:
        raise FlyqlError(
            f"invalid duration unit '{unit}' — expected one of {_DURATION_UNITS}"
        )
    # Only an optional minus sign and ASCII digits: int() also accepts
    # spaces, underscores and digits of other scripts.
    if _DURATION_NUMBER_RE.fullmatch(value[:-1]) is None:
        raise FlyqlError(f"invalid duration value: {value!r}")
    try:
        return Duration(value=int(value[:-1]), unit=unit)
    except (ValueError, FlyqlError) as e:
        raise FlyqlError(f"invalid duration value: {value!r}") from e


ParameterLocation = Literal[
    "value",
    "list",
    "function",
    "transformer_argument",
    "renderer_argument",
    "template",
]


@dataclass(frozen=True)
class ParameterRef:
    """One use of a parameter. ``range`` is None when the position is not
    known: for the argument of a function, and for a template in a string that
    has escape sequences."""

    name: str
    positional: bool
    location: ParameterLocation
    range: Optional[Range] = None


def _is_quoted(quoted: Optional[Sequence[bool]], index: int) -> bool:
    # A host that builds arguments does not say which strings are in quotes.
    return quoted is None or index >= len(quoted) or quoted[index]


class ParameterCollector:
    """Collects the uses of parameters, from left to right."""

    def __init__(self, interpolate: bool) -> None:
        self.interpolate = interpolate
        self.refs: List[ParameterRef] = []

    def add(
        self, value: Any, location: ParameterLocation, value_range: Optional[Range]
    ) -> None:
        if isinstance(value, Parameter):
            self.refs.append(
                ParameterRef(value.name, value.positional, location, value_range)
            )

    def add_template(self, text: Any, text_range: Optional[Range]) -> None:
        """Add the references in a quoted string. ``text_range`` is the range
        of the string with its quotes."""
        if not self.interpolate or not isinstance(text, str):
            return
        # When the string has an escape sequence, a position in the text is
        # not a position in the source.
        has_range = (
            text_range is not None
            and text_range.end - text_range.start == len(text) + 2
        )
        for part in scan_template(text):
            if isinstance(part, TemplateReference):
                ref_range = None
                if has_range and text_range is not None:
                    start = text_range.start + 1
                    ref_range = Range(start + part.start, start + part.end)
                self.refs.append(ParameterRef(part.name, False, "template", ref_range))

    def add_arguments(
        self,
        arguments: Sequence[Any],
        ranges: Optional[Sequence[Range]],
        quoted: Optional[Sequence[bool]],
        location: ParameterLocation,
    ) -> None:
        for i, argument in enumerate(arguments):
            arg_range = ranges[i] if ranges and i < len(ranges) else None
            self.add(argument, location, arg_range)
            if _is_quoted(quoted, i):
                self.add_template(argument, arg_range)

    def add_expression(self, expr: Expression) -> None:
        self.add(expr.value, "value", expr.value_range)
        if expr.value_type == LiteralKind.STRING:
            self.add_template(expr.value, expr.value_range)
        types = expr.values_types or []
        for i, value in enumerate(expr.values or []):
            ranges = expr.value_ranges
            value_range = ranges[i] if ranges and i < len(ranges) else None
            self.add(value, "list", value_range)
            if i < len(types) and types[i] == LiteralKind.STRING:
                self.add_template(value, value_range)
        if isinstance(expr.value, FunctionCall):
            for argument in expr.value.parameter_args:
                self.add(argument, "function", None)
        for t in expr.key.transformers:
            self.add_arguments(
                t.arguments,
                t.argument_ranges,
                t.quoted_arguments,
                "transformer_argument",
            )

    def add_node(self, node: Optional[Node]) -> None:
        if node is None:
            return
        self.add_node(node.left)
        if node.expression is not None:
            self.add_expression(node.expression)
        self.add_node(node.right)


def parameters(
    node: Optional[Node], *, interpolate: bool = False
) -> List[ParameterRef]:
    """Return the parameters of a parsed query, from left to right.

    In one condition, the order is: the value, the elements of the list, the
    arguments of the function, the arguments of the transformers of the key.
    A name that the query uses two times is in the result two times.

    With ``interpolate``, the result also has the references in the quoted
    strings. A part of a string that is not a correct template is not in the
    result; ``bind_params`` gives the error for it.
    """
    collector = ParameterCollector(interpolate)
    collector.add_node(node)
    return collector.refs


class ParameterBinder:
    """The values of the parameters, and which of them the query uses."""

    def __init__(
        self,
        params: Dict[str, Any],
        interpolate: bool,
        modifiers: Optional[ModifierRegistry],
    ) -> None:
        if not isinstance(params, dict):
            raise FlyqlError("bind_params() params must be a dict")
        self.params = params
        self.interpolate = interpolate
        self.modifiers = (
            modifiers if modifiers is not None else default_modifier_registry()
        )
        self.consumed: Set[str] = set()
        self.max_positional = 0
        self.unset: List[Expression] = []
        self._template_references = 0
        self._template_text = 0
        self._list_items = 0
        self._value_text = 0

    def resolve(self, param: Parameter) -> Any:
        """Look up a value, mark it as used and keep the largest index."""
        if param.positional:
            # int() refuses a text of thousands of digits. An index that is
            # too large always has an index before it that has no value.
            digits = param.name.lstrip("0") or "0"
            index = int(digits) if len(digits) <= 18 else sys.maxsize
            self.max_positional = max(self.max_positional, index)
        value = self._lookup(param.name)
        self.charge_text(value)
        return value

    def charge_text(self, value: Any) -> None:
        """Count the text of a value each time the query uses it."""
        if isinstance(value, ColumnRef):
            value = value.name
        if isinstance(value, str):
            self._value_text += len(value)
        elif isinstance(value, float) and math.isfinite(value):
            # SQL has all digits of a number: 1e308 has 309 of them. A decimal
            # digit is more than three bits.
            self._value_text += abs(math.frexp(value)[1]) // 3
        elif isinstance(value, int) and not INT64_MIN <= value <= INT64_MAX:
            self._value_text += value.bit_length() // 3
        if self._value_text > MAX_VALUE_TEXT:
            raise FlyqlError(
                f"parameter values are too long: the limit is {MAX_VALUE_TEXT} characters"
            )

    def charge_list(self, items: Sequence[Any]) -> None:
        """Count the items of a list each time the query uses it."""
        self._list_items += len(items)
        if self._list_items > MAX_LIST_ITEMS:
            raise FlyqlError(
                f"too many items in list parameters: the limit is {MAX_LIST_ITEMS}"
            )

    def _lookup(self, name: str) -> Any:
        if name not in self.params:
            raise FlyqlError(f"unbound parameter: ${name}")
        self.consumed.add(name)
        return self.params[name]

    def resolve_scalar(self, param: Parameter) -> Any:
        """Look up a value in a position that does not accept a list."""
        value = self.resolve(param)
        if isinstance(value, (list, tuple)):
            raise FlyqlError(f"array value for scalar parameter: ${param.name}")
        return value

    def resolve_plain(self, param: Parameter) -> Any:
        """Look up a value in a position that accepts only a plain scalar."""
        value = self.resolve_scalar(param)
        _refuse_marker(value, param.name)
        return value

    def expand(self, text: str, operator: Optional[str] = None) -> str:
        """Replace the references in a quoted string. The values are not read
        again."""
        if not self.interpolate:
            return text
        writer = TemplateWriter(operator)
        for part in scan_template(text):
            if isinstance(part, TemplateError):
                raise FlyqlError(part.message)
            if isinstance(part, str):
                writer.write(part)
                continue
            self._template_references += 1
            if self._template_references > MAX_TEMPLATE_REFERENCES:
                raise FlyqlError(
                    f"too many template references: the limit is {MAX_TEMPLATE_REFERENCES}"
                )
            value = self._lookup(part.name)
            items = value if isinstance(value, (list, tuple)) else (value,)
            if items is value:
                self.charge_list(items)
            for item in items:
                _refuse_marker(item, part.name)
            self._template_text += len(
                write_reference(writer, part, value, self.modifiers)
            )
            if self._template_text > MAX_TEMPLATE_TEXT:
                raise FlyqlError(
                    f"template values are too long: the limit is {MAX_TEMPLATE_TEXT} characters"
                )
        return writer.text()

    def bind_arguments(
        self, kind: str, arguments: List[Any], quoted: Optional[Sequence[bool]]
    ) -> None:
        """Resolve the arguments of a transformer or a renderer in place."""
        for i, argument in enumerate(arguments):
            if isinstance(argument, Parameter):
                value = self.resolve(argument)
                _refuse_marker(value, argument.name)
                # bool is a subclass of int.
                if isinstance(value, bool) or not isinstance(value, (str, int, float)):
                    raise FlyqlError(
                        f"{kind} argument parameter must be a scalar: ${argument.name}"
                    )
                arguments[i] = value
            elif isinstance(argument, str) and _is_quoted(quoted, i):
                arguments[i] = self.expand(argument)

    def finish(self, allow_unused: bool) -> None:
        """Check the names after the binding."""
        if not allow_unused:
            for key in self.params:
                if key not in self.consumed:
                    raise FlyqlError(f"unused parameter: {key}")
        # Every positional index from 1 to the largest must have a value.
        for i in range(1, self.max_positional + 1):
            if str(i) not in self.params:
                raise FlyqlError(f"unbound parameter: ${i}")


def _bind_function_call(fc: FunctionCall, binder: ParameterBinder) -> None:
    """Resolve parameters within a FunctionCall in place."""
    if not fc.parameter_args:
        return

    if fc.name == "ago":
        # ago(...) takes durations. Each parameter must resolve to a string
        # like "5m" or directly to a Duration-compatible value.
        for param in fc.parameter_args:
            value = binder.resolve_plain(param)
            if isinstance(value, str):
                fc.duration_args.append(_parse_duration(value))
            elif isinstance(value, Duration):
                # The object can change after its construction.
                validate_duration(value)
                fc.duration_args.append(value)
            else:
                raise FlyqlError(
                    f"ago() parameter must be a duration string or Duration, "
                    f"got {type(value).__name__}"
                )
        # The limit also applies to the total of the durations.
        validate_durations(fc.duration_args)
    elif fc.name == "today":
        # today(timezone)
        if len(fc.parameter_args) > 1:
            raise FlyqlError("today() accepts at most one parameter (timezone)")
        value = binder.resolve_plain(fc.parameter_args[0])
        if not isinstance(value, str):
            raise FlyqlError(
                f"today() timezone parameter must be a string, got {type(value).__name__}"
            )
        fc.timezone = value
    elif fc.name == "startOf":
        # startOf(unit, timezone?) — parameter could be either position
        # depending on what was already provided as a literal.
        # If unit was provided as literal, params fill timezone; otherwise
        # the first param is the unit, second (if any) is timezone.
        idx = 0
        if not fc.unit:
            value = binder.resolve_plain(fc.parameter_args[idx])
            if not isinstance(value, str):
                raise FlyqlError(
                    f"startOf() unit parameter must be a string, got {type(value).__name__}"
                )
            if value not in ("day", "week", "month"):
                raise FlyqlError(
                    f"invalid unit '{value}' — expected 'day', 'week', or 'month'"
                )
            fc.unit = value
            idx += 1
        if idx < len(fc.parameter_args):
            value = binder.resolve_plain(fc.parameter_args[idx])
            if not isinstance(value, str):
                raise FlyqlError(
                    f"startOf() timezone parameter must be a string, got {type(value).__name__}"
                )
            fc.timezone = value
            idx += 1
        if idx < len(fc.parameter_args):
            raise FlyqlError(
                "startOf() accepts at most two parameters (unit, timezone)"
            )
    elif fc.name == "now":
        raise FlyqlError("now() does not accept arguments")
    else:
        raise FlyqlError(f"unknown function: {fc.name}")

    # All parameter args have been resolved into the proper fields; clear them.
    fc.parameter_args = []


def _bind_expression(expr: Expression, binder: ParameterBinder) -> None:
    """Resolve parameters in a single Expression in place."""
    _bind_value(expr, binder)
    for t in expr.key.transformers:
        binder.bind_arguments("transformer", t.arguments, t.quoted_arguments)


def _bind_value(expr: Expression, binder: ParameterBinder) -> None:
    # Case 0: a parameter is the whole list. The result is the same as the
    # expression of a literal list.
    if isinstance(expr.value, Parameter) and expr.operator in (
        Operator.IN.value,
        Operator.NOT_IN.value,
    ):
        items = binder.resolve(expr.value)
        if items is Unset:
            binder.unset.append(expr)
            return
        if not isinstance(items, (list, tuple)):
            raise FlyqlError(f"list parameter expects an array: ${expr.value.name}")
        # Before the copy of the list.
        binder.charge_list(items)
        for item in items:
            _refuse_unset_element(item, expr.value.name)
            binder.charge_text(item)
        typed = [_typed_value(item) for item in items]
        expr.values = [value for value, _ in typed]
        expr.values_types = [kind for _, kind in typed] or None
        expr.value = None
        expr.value_type = None
        return

    # Case 1: expression.value is a Parameter
    if isinstance(expr.value, Parameter):
        value = binder.resolve_scalar(expr.value)
        if value is Unset:
            binder.unset.append(expr)
            return
        expr.value, expr.value_type = _typed_value(value)
        return

    # Case 2: expression.value is a FunctionCall with parameter_args
    if isinstance(expr.value, FunctionCall):
        _bind_function_call(expr.value, binder)
        return

    # Case 3: expression.value is a quoted string
    if expr.value_type == LiteralKind.STRING and isinstance(expr.value, str):
        expr.value = binder.expand(expr.value, expr.operator)
        return

    # Case 4: expression.values contains Parameters or strings (IN-list)
    if expr.values is not None:
        new_values = []
        new_types = []
        existing_types = expr.values_types or []
        for i, v in enumerate(expr.values):
            if isinstance(v, Parameter):
                name = v.name
                v = binder.resolve_scalar(v)
                _refuse_unset_element(v, name)
                v, kind = _typed_value(v)
            else:
                kind = (
                    existing_types[i] if i < len(existing_types) else _value_type_for(v)
                )
                if kind == LiteralKind.STRING:
                    v = binder.expand(v)
            new_values.append(v)
            new_types.append(kind)
        expr.values = new_values
        expr.values_types = new_types


def _walk(node: Union[Node, None], binder: ParameterBinder) -> None:
    if node is None:
        return
    if node.expression is not None:
        _bind_expression(node.expression, binder)
    _walk(node.left, binder)
    _walk(node.right, binder)


def bind_params(
    node: Node,
    params: Dict[str, Any],
    *,
    allow_unused: bool = False,
    interpolate: bool = False,
    modifiers: Optional[ModifierRegistry] = None,
) -> Node:
    """Substitute parameter placeholders in a parsed AST with concrete values.

    It mutates the tree in place. Do not reuse a bound AST with different
    parameter sets — parse a fresh tree instead.

    Args:
        node: The root Node of a parsed FlyQL query.
        params: A dict mapping parameter names (without the `$` prefix) to
            concrete values. Positional parameters use string keys of digits
            (e.g. ``{"1": 42}``). ``ColumnRef(name)`` puts a column in the
            place of the parameter. ``Unset`` removes the condition, with a
            ``not`` before it. When no condition stays, the query is one
            constant that is true.
        allow_unused: Accept a parameter that the query does not use. The
            default is an error.
        interpolate: Replace ``${name}`` and ``${name:modifier}`` in quoted
            strings. ``$$`` is a dollar sign. By default a string stays as it
            is.
        modifiers: The modifiers for ``${name:modifier}``. The default is
            ``default_modifier_registry()``.

    Returns:
        The same Node, with parameters substituted in place.

    Raises:
        FlyqlError: if a referenced parameter is missing, an extra parameter
            is provided without ``allow_unused``, a value has an unsupported
            type, or a template is not correct.
    """
    binder = ParameterBinder(params, interpolate, modifiers)
    _walk(node, binder)
    binder.finish(allow_unused)
    # Last, because an error must not leave a constant in the tree.
    for expr in binder.unset:
        _bind_unset(expr)
    if binder.unset:
        _remove_unset(node)
    return node
