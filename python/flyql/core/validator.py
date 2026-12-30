"""AST validator producing positioned diagnostics for editor integration.

Two unrelated transformer-like types coexist in this project after the
``flyql.core.key.Transformer`` → ``KeyTransformer`` rename:

- ``flyql.core.key.KeyTransformer`` — AST dataclass (parsed transformer
  invocation with ranges). Accessed via ``expression.key.transformers`` and
  never imported directly in this module.
- ``flyql.transformers.base.Transformer`` — ABC (functional transformer with
  ``.apply()``, ``.sql()``, ``arg_schema``). Imported here as ``TransformerDef``
  purely for stylistic clarity — the former collision with the AST class is
  resolved.

Range semantics per diagnostic code (highlight the smallest span the user must
edit to fix the error):

    unknown_column       -> key.segment_ranges[0]
    unknown_transformer  -> transformer.name_range
    arg_count            -> transformer.range (full name(args...) span)
    arg_type             -> transformer.argument_ranges[j]
    chain_type           -> transformer.name_range
    invalid_ast          -> Range(0, 0)
"""

import re
from copy import copy
from dataclasses import dataclass, replace
from datetime import date, datetime
from typing import Any, Collection, List, Literal, Optional, Tuple

from flyql.core.column import Column, ColumnSchema
from flyql.core.constants import Operator
from flyql.core.expression import Expression, is_allowed_value
from flyql.core.range import Range
from flyql.core.tree import Node
from flyql.flyql_type import Type, type_permits_unknown_children
from flyql.literal import LiteralKind
from flyql.transformers.base import Transformer as TransformerDef
from flyql.transformers.registry import TransformerRegistry, default_registry

DiagnosticSeverity = Literal["error", "warning"]

from flyql.errors_generated import (
    CODE_ARG_COUNT,
    CODE_ARG_TYPE,
    CODE_CHAIN_TYPE,
    CODE_INVALID_AST,
    CODE_INVALID_COLUMN_VALUE,
    CODE_INVALID_DATETIME_LITERAL,
    CODE_INVALID_NUMBER_LITERAL,
    CODE_INVALID_REGEX,
    CODE_NUMBER_FOR_TEXT_VALUE,
    CODE_RENDERER_ARG_COUNT,
    CODE_RENDERER_ARG_TYPE,
    CODE_UNKNOWN_COLUMN,
    CODE_UNKNOWN_COLUMN_VALUE,
    CODE_UNKNOWN_PARAMETER,
    CODE_UNKNOWN_RENDERER,
    CODE_UNKNOWN_TRANSFORMER,
    CODE_VALUE_NOT_ALLOWED,
    VALIDATOR_REGISTRY,
    ErrorEntry,
)

# The optional RE2 compiler, for the check of a `~` / `!~` pattern.
try:
    import re2  # type: ignore[import-untyped]

    _HAVE_RE2 = True
except ImportError:  # pragma: no cover - exercised via the no-re2 test
    re2 = None
    _HAVE_RE2 = False

# Letters and digits of any script (the same characters that the parser
# accepts in an unquoted key), plus the key punctuation.
_VALID_COLUMN_NAME_RE = re.compile(r"^[\w.:/@|\-]+$")

# Lenient iso8601 matcher — same family accepted by the matcher's
# _parse_iso_string_to_ms helper. Accepts T or space separator, optional
# sub-second, optional Z/offset suffix, or a pure date form.
_ISO8601_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_ISO8601_FULL_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$"
)

# The text of a decimal number: an optional sign, digits with an optional
# fraction, and an optional exponent. The same rule in the three languages.
_NUMBER_LITERAL_RE = re.compile(
    r"^[+-]?([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?\Z"
)

# The literals whose value is text: a string, and a date without quotes.
_TEXT_KINDS = frozenset({LiteralKind.STRING, LiteralKind.DATE})

_NUMBER_COMPARISON_OPERATORS = frozenset(
    {
        Operator.EQUALS.value,
        Operator.NOT_EQUALS.value,
        Operator.GREATER_THAN.value,
        Operator.LOWER_THAN.value,
        Operator.GREATER_OR_EQUALS_THAN.value,
        Operator.LOWER_OR_EQUALS_THAN.value,
    }
)


def _is_valid_iso8601(s: str) -> bool:
    """Shape AND calendar validity check.

    Rejects inputs that match the shape regex but represent impossible
    calendar values (e.g. ``'2026-13-45'``, ``'2026-02-31'``) — the
    matcher will reject these at coerce time, so the validator warns now.
    """
    if not s:
        return False
    if _ISO8601_DATE_RE.match(s):
        try:
            date.fromisoformat(s)
            return True
        except ValueError:
            return False
    if _ISO8601_FULL_RE.match(s):
        # Normalise Z → +00:00 and space → T for fromisoformat (3.10 strict).
        candidate = s
        if candidate.endswith("Z"):
            candidate = candidate[:-1] + "+00:00"
        if " " in candidate:
            candidate = candidate.replace(" ", "T", 1)
        try:
            datetime.fromisoformat(candidate)
            return True
        except ValueError:
            return False
    return False


@dataclass(frozen=True)
class Diagnostic:
    range: Range
    message: str
    severity: DiagnosticSeverity
    code: str
    error: Optional[ErrorEntry] = None


def make_diag(
    range: Range,
    code: str,
    severity: DiagnosticSeverity,
    message: str,
) -> Diagnostic:
    # Drift between code constants and registry is caught at build time by
    # the parity test; on miss we still return a Diagnostic (error=None).
    entry = VALIDATOR_REGISTRY.get(code)
    return Diagnostic(
        range=range, code=code, severity=severity, message=message, error=entry
    )


__all__ = [
    "Diagnostic",
    "DiagnosticSeverity",
    "ErrorEntry",
    "diagnose",
    "make_diag",
    "CODE_UNKNOWN_COLUMN",
    "CODE_UNKNOWN_TRANSFORMER",
    "CODE_ARG_COUNT",
    "CODE_ARG_TYPE",
    "CODE_CHAIN_TYPE",
    "CODE_INVALID_AST",
    "CODE_UNKNOWN_COLUMN_VALUE",
    "CODE_INVALID_COLUMN_VALUE",
    "CODE_INVALID_DATETIME_LITERAL",
    "CODE_INVALID_NUMBER_LITERAL",
    "CODE_INVALID_REGEX",
    "CODE_NUMBER_FOR_TEXT_VALUE",
    "CODE_UNKNOWN_PARAMETER",
    "CODE_UNKNOWN_RENDERER",
    "CODE_RENDERER_ARG_COUNT",
    "CODE_RENDERER_ARG_TYPE",
]


def diagnose(
    ast: Optional[Node],
    schema: ColumnSchema,
    registry: Optional[TransformerRegistry] = None,
    *,
    strict_datetime_literals: bool = False,
    check_regex: bool = True,
    parameters: Optional[Collection[str]] = None,
    interpolate: bool = False,
) -> List[Diagnostic]:
    """Return the diagnostics of a parsed query for a column schema.

    ``strict_datetime_literals`` gives the diagnostic
    ``invalid_datetime_literal`` the severity ``error``. The default
    severity is ``warning``.

    ``check_regex`` compiles the pattern of ``~`` and ``!~`` as an RE2
    regular expression, the dialect of the matchers, ClickHouse and
    StarRocks, and gives ``invalid_regex`` for a pattern that does not
    compile. The check needs the ``google-re2`` package, the optional
    ``[re2]`` extra; without it, the pattern is not checked. PostgreSQL
    accepts syntax that RE2 does not have, such as a backreference or a
    lookahead: pass ``False`` for a host that permits such patterns.

    ``parameters`` has the names of the known parameters, without ``$``. When
    it is not ``None``, a parameter with a different name gives the warning
    ``unknown_parameter``. With ``interpolate``, the check includes the
    references in quoted strings.
    """
    if ast is None:
        return []
    if registry is None:
        registry = default_registry()
    datetime_severity: DiagnosticSeverity = (
        "error" if strict_datetime_literals else "warning"
    )
    diags = _walk(ast, schema, registry, datetime_severity, check_regex)
    if parameters is not None:
        diags.extend(_diagnose_parameters(ast, parameters, interpolate))
    return diags


def _diagnose_parameters(
    node: Node, known: Collection[str], interpolate: bool
) -> List[Diagnostic]:
    # flyql.bind imports flyql.core.
    from flyql.bind import parameters

    if node.expression is None:
        return [
            diag
            for child in (node.left, node.right)
            if child is not None
            for diag in _diagnose_parameters(child, known, interpolate)
        ]
    expression = node.expression
    return [
        unknown_parameter_diag(
            ref.name,
            ref.range
            or (ref.location == "function" and expression.value_range)
            or expression.range,
        )
        for ref in parameters(node, interpolate=interpolate)
        if ref.name not in known
    ]


def unknown_parameter_diag(name: str, source_range: Range) -> Diagnostic:
    return make_diag(
        range=source_range,
        code=CODE_UNKNOWN_PARAMETER,
        severity="warning",
        message=f"unknown parameter: ${name}",
    )


def _walk(
    node: Node,
    schema: ColumnSchema,
    registry: TransformerRegistry,
    datetime_severity: DiagnosticSeverity,
    check_regex: bool,
) -> List[Diagnostic]:
    if node.expression is not None:
        if _is_bound_list(node.expression):
            return _diagnose_bound_list(
                node.expression, schema, registry, datetime_severity, check_regex
            )
        return _diagnose_expression(
            node.expression, schema, registry, datetime_severity, check_regex
        )
    diags: List[Diagnostic] = []
    if node.left is not None:
        diags.extend(_walk(node.left, schema, registry, datetime_severity, check_regex))
    if node.right is not None:
        diags.extend(
            _walk(node.right, schema, registry, datetime_severity, check_regex)
        )
    return diags


def _is_bound_list(expression: Expression) -> bool:
    """Report if a parameter was the whole list: its elements have no ranges."""
    return bool(
        expression.values
        and not expression.value_ranges
        and expression.value_range is not None
    )


def _diagnose_bound_list(
    expression: Expression,
    schema: ColumnSchema,
    registry: TransformerRegistry,
    datetime_severity: DiagnosticSeverity,
    check_regex: bool,
) -> List[Diagnostic]:
    """Check each element of a list that came from a parameter. The range is
    the parameter, so there is one diagnostic for each code."""
    source = expression.value_range
    if source is None:
        return []
    condition = copy(expression)
    # A different range for each element, because a second problem in one range
    # has no diagnostic. These ranges are after the end of the condition.
    condition.value_ranges = [
        Range(source.end + i, source.end + i)
        for i in range(1, len(expression.values or []) + 1)
    ]
    diags: List[Diagnostic] = []
    seen = set()
    for diag in _diagnose_expression(
        condition, schema, registry, datetime_severity, check_regex
    ):
        if diag.range.start > source.end:
            if diag.code in seen:
                continue
            seen.add(diag.code)
            diag = replace(diag, range=source)
        diags.append(diag)
    return diags


def _diagnose_expression(
    expression: Expression,
    schema: ColumnSchema,
    registry: TransformerRegistry,
    datetime_severity: DiagnosticSeverity = "warning",
    check_regex: bool = True,
) -> List[Diagnostic]:
    if expression.value_type == LiteralKind.CONSTANT:
        # bind_params replaced the condition: the database does not read the key.
        return []

    diags: List[Diagnostic] = []

    if (
        not expression.key.segments
        or not expression.key.segment_ranges
        or len(expression.key.segment_ranges) < 1
    ):
        diags.append(
            make_diag(
                range=Range(0, 0),
                code=CODE_INVALID_AST,
                severity="error",
                message="AST missing source ranges \u2014 diagnose() requires a parser-produced AST",
            )
        )
        return diags

    prev_output_type: Optional[Type] = None
    # map_col is the Map column when the key is a path to a value of a map.
    map_col: Optional[Column] = None
    col = schema.get(expression.key.segments[0])
    if col is None:
        diags.append(
            make_diag(
                range=expression.key.segment_ranges[0],
                code=CODE_UNKNOWN_COLUMN,
                severity="error",
                message=f"column '{expression.key.segments[0]}' is not defined",
            )
        )
    else:
        for i in range(1, len(expression.key.segments)):
            seg = expression.key.segments[i]
            if seg == "":
                break  # trailing dot — user still typing
            if col.children is None:
                if type_permits_unknown_children(col.type):
                    if col.type == Type.Map:
                        map_col = col
                    col = None
                    break
                diags.append(
                    make_diag(
                        range=expression.key.segment_ranges[i],
                        code=CODE_UNKNOWN_COLUMN,
                        severity="error",
                        message=f"column '{seg}' is not defined",
                    )
                )
                col = None
                break
            child = col.children.get(seg)
            if child is None:
                if type_permits_unknown_children(col.type):
                    col = None
                    break
                diags.append(
                    make_diag(
                        range=expression.key.segment_ranges[i],
                        code=CODE_UNKNOWN_COLUMN,
                        severity="error",
                        message=f"column '{seg}' is not defined",
                    )
                )
                col = None
                break
            col = child
        if col is not None and col.type != Type.Unknown:
            prev_output_type = col.type

    for transformer in expression.key.transformers:
        t: Optional[TransformerDef] = registry.get(transformer.name)

        if t is None:
            diags.append(
                make_diag(
                    range=transformer.name_range,
                    code=CODE_UNKNOWN_TRANSFORMER,
                    severity="error",
                    message=f"unknown transformer: '{transformer.name}'",
                )
            )
            prev_output_type = None
            continue

        required_count = sum(1 for s in t.arg_schema if s.required)
        max_count = len(t.arg_schema)
        got = len(transformer.arguments)
        if got < required_count or got > max_count:
            if required_count == max_count:
                expect_str = f"{required_count} arguments"
            else:
                expect_str = f"{required_count}..{max_count} arguments"
            diags.append(
                make_diag(
                    range=transformer.range,
                    code=CODE_ARG_COUNT,
                    severity="error",
                    message=f"{transformer.name} expects {expect_str}, got {got}",
                )
            )

        for j, arg in enumerate(transformer.arguments):
            if j >= len(t.arg_schema):
                break
            expected = t.arg_schema[j].type
            actual = _python_to_flyql_type(arg)
            if actual is None:
                continue
            if actual == expected:
                continue
            if actual == Type.Int and expected == Type.Float:
                continue
            diags.append(
                make_diag(
                    range=transformer.argument_ranges[j],
                    code=CODE_ARG_TYPE,
                    severity="error",
                    message=f"argument {j + 1} of {transformer.name}: expected {expected.value}, got {actual.value}",
                )
            )

        if (
            prev_output_type is not None
            and t.input_type is not Type.Any
            and prev_output_type != t.input_type
        ):
            diags.append(
                make_diag(
                    range=transformer.name_range,
                    code=CODE_CHAIN_TYPE,
                    severity="error",
                    message=f"{transformer.name} expects {t.input_type.value} input, got {prev_output_type.value}",
                )
            )

        prev_output_type = t.output_type

    emitted_ranges: set = set()

    if (
        expression.value_type == LiteralKind.COLUMN
        and isinstance(expression.value, str)
        and expression.value != ""
    ):
        if not _VALID_COLUMN_NAME_RE.match(expression.value):
            if expression.value_range is not None:
                diags.append(
                    make_diag(
                        range=expression.value_range,
                        code=CODE_INVALID_COLUMN_VALUE,
                        severity="error",
                        message=f"invalid character in column name '{expression.value}'",
                    )
                )
                emitted_ranges.add(
                    (expression.value_range.start, expression.value_range.end)
                )
        else:
            resolved, parent_permissive = _walk_and_check_permissive(
                schema, expression.value.split(".")
            )
            if (
                not resolved
                and not parent_permissive
                and expression.value_range is not None
            ):
                diags.append(
                    make_diag(
                        range=expression.value_range,
                        code=CODE_UNKNOWN_COLUMN_VALUE,
                        severity="error",
                        message=f"column '{expression.value}' is not defined",
                    )
                )
                emitted_ranges.add(
                    (expression.value_range.start, expression.value_range.end)
                )

    if expression.values_types is not None and expression.values is not None:
        for i, vt in enumerate(expression.values_types):
            if vt == LiteralKind.COLUMN and isinstance(expression.values[i], str):
                val: str = expression.values[i]
                if not _VALID_COLUMN_NAME_RE.match(val):
                    if expression.value_ranges is not None and i < len(
                        expression.value_ranges
                    ):
                        diags.append(
                            make_diag(
                                range=expression.value_ranges[i],
                                code=CODE_INVALID_COLUMN_VALUE,
                                severity="error",
                                message=f"invalid character in column name '{val}'",
                            )
                        )
                        emitted_ranges.add(
                            (
                                expression.value_ranges[i].start,
                                expression.value_ranges[i].end,
                            )
                        )
                else:
                    resolved, parent_permissive = _walk_and_check_permissive(
                        schema, val.split(".")
                    )
                    if (
                        not resolved
                        and not parent_permissive
                        and expression.value_ranges is not None
                        and i < len(expression.value_ranges)
                    ):
                        diags.append(
                            make_diag(
                                range=expression.value_ranges[i],
                                code=CODE_UNKNOWN_COLUMN_VALUE,
                                severity="error",
                                message=f"column '{val}' is not defined",
                            )
                        )
                        emitted_ranges.add(
                            (
                                expression.value_ranges[i].start,
                                expression.value_ranges[i].end,
                            )
                        )

    # Decision 16: invalid_datetime_literal emits only when no earlier
    # diagnostic fired for the same range. Date/DateTime column trigger.
    if col is not None and col.type in (Type.Date, Type.DateTime):
        if (
            expression.value_type == LiteralKind.STRING
            and isinstance(expression.value, str)
            and expression.value_range is not None
        ):
            key = (expression.value_range.start, expression.value_range.end)
            if key not in emitted_ranges and not _is_valid_iso8601(expression.value):
                diags.append(
                    make_diag(
                        range=expression.value_range,
                        code=CODE_INVALID_DATETIME_LITERAL,
                        severity=datetime_severity,
                        message=f"invalid iso8601 datetime literal '{expression.value}' "
                        f"for {col.type.value} column '{col.name}'",
                    )
                )
                emitted_ranges.add(key)
        if (
            expression.values is not None
            and expression.values_types is not None
            and expression.value_ranges is not None
        ):
            for i, vt in enumerate(expression.values_types):
                if vt != LiteralKind.STRING:
                    continue
                if i >= len(expression.values) or i >= len(expression.value_ranges):
                    continue
                v = expression.values[i]
                if not isinstance(v, str):
                    continue
                r = expression.value_ranges[i]
                key = (r.start, r.end)
                if key in emitted_ranges:
                    continue
                if not _is_valid_iso8601(v):
                    diags.append(
                        make_diag(
                            range=r,
                            code=CODE_INVALID_DATETIME_LITERAL,
                            severity=datetime_severity,
                            message=f"invalid iso8601 datetime literal '{v}' "
                            f"for {col.type.value} column '{col.name}'",
                        )
                    )
                    emitted_ranges.add(key)

    # invalid_number_literal: a string literal that is not a number, compared
    # with a number. The database cannot convert such a value. The number is
    # an Int or Float column, the output of the transformer chain of the key,
    # or a value of a map whose values are numbers.
    # Precedence: suppress when another diagnostic already fired for the range.
    number_subject = ""
    has_transformers = bool(expression.key.transformers)
    if has_transformers:
        if prev_output_type in (Type.Int, Type.Float):
            last = expression.key.transformers[-1]
            number_subject = (
                f"{prev_output_type.value} result of transformer '{last.name}'"
            )
    elif col is not None and col.type in (Type.Int, Type.Float):
        number_subject = f"{col.type.value} column '{col.name}'"
    elif map_col is not None and map_col.value_type in (Type.Int, Type.Float):
        number_subject = (
            f"{map_col.value_type.value} values of map column '{map_col.name}'"
        )
    if number_subject:
        candidates: List[Tuple[Any, Optional[Range]]] = []
        if expression.operator in _NUMBER_COMPARISON_OPERATORS:
            if expression.value_type in _TEXT_KINDS:
                candidates.append((expression.value, expression.value_range))
        elif (
            expression.operator in (Operator.IN.value, Operator.NOT_IN.value)
            and expression.values is not None
            and expression.values_types is not None
            and expression.value_ranges is not None
        ):
            for i, vt in enumerate(expression.values_types):
                if vt not in _TEXT_KINDS:
                    continue
                if i >= len(expression.values) or i >= len(expression.value_ranges):
                    continue
                candidates.append((expression.values[i], expression.value_ranges[i]))
        for value, value_range in candidates:
            if not isinstance(value, str) or value_range is None:
                continue
            key = (value_range.start, value_range.end)
            if key in emitted_ranges or _NUMBER_LITERAL_RE.match(value):
                continue
            diags.append(
                make_diag(
                    range=value_range,
                    code=CODE_INVALID_NUMBER_LITERAL,
                    severity="error",
                    message=f"invalid number literal '{value}' for {number_subject}",
                )
            )
            emitted_ranges.add(key)

    # number_for_text_value: a number compared with a value of a map whose
    # values are text. The database compares text with text, so the result is
    # an error or a comparison in text order. The host gives the type of the
    # values on the column. A key with a transformer is not checked.
    if (
        map_col is not None
        and map_col.value_type == Type.String
        and not has_transformers
    ):
        key_text = ".".join(expression.key.segments)
        number_candidates: List[Tuple[Any, Optional[Range]]] = []
        if expression.operator in _NUMBER_COMPARISON_OPERATORS:
            number_candidates.append((expression.value_type, expression.value_range))
        elif (
            expression.operator in (Operator.IN.value, Operator.NOT_IN.value)
            and expression.values_types is not None
            and expression.value_ranges is not None
        ):
            for i, vt in enumerate(expression.values_types):
                if i < len(expression.value_ranges):
                    number_candidates.append((vt, expression.value_ranges[i]))
        for kind, value_range in number_candidates:
            if value_range is None or kind not in (
                LiteralKind.INTEGER,
                LiteralKind.BIGINT,
                LiteralKind.FLOAT,
            ):
                continue
            key = (value_range.start, value_range.end)
            if key in emitted_ranges:
                continue
            cast = "float" if kind == LiteralKind.FLOAT else "int"
            diags.append(
                make_diag(
                    range=value_range,
                    code=CODE_NUMBER_FOR_TEXT_VALUE,
                    severity="error",
                    message=f"the values of '{map_col.name}' are text; "
                    f"write {key_text}|{cast} to compare as a number",
                )
            )
            emitted_ranges.add(key)

    # invalid_regex: the string literal of ~ or !~ does not compile as an RE2
    # regular expression. The matcher and the database cannot compile it.
    # Without the optional re2 package there is no RE2 compiler, so there is
    # no check: the `re` module accepts a different syntax.
    if (
        check_regex
        and _HAVE_RE2
        and expression.operator in (Operator.REGEX.value, Operator.NOT_REGEX.value)
        and expression.value_type == LiteralKind.STRING
        and isinstance(expression.value, str)
        and expression.value_range is not None
    ):
        key = (expression.value_range.start, expression.value_range.end)
        if key not in emitted_ranges:
            try:
                re2.compile(expression.value)
            except Exception as err:  # pylint: disable=broad-exception-caught
                diags.append(
                    make_diag(
                        range=expression.value_range,
                        code=CODE_INVALID_REGEX,
                        severity="error",
                        message=f"invalid regular expression '{expression.value}': {err}",
                    )
                )
                emitted_ranges.add(key)

    # Values allowlist: applies to =/!= equality values and in/not-in list
    # elements, mirroring the generators. A nested column has its own list; a
    # path inside a column has none. Null literals, patterns (like/regex) and column references are not domain
    # values and are never checked. Precedence: suppress when another
    # diagnostic already fired for the range.
    # A path that is not complete, `user.`, has an empty segment.
    if col is not None and col.values and "" not in expression.key.segments:
        if (
            expression.operator in (Operator.EQUALS.value, Operator.NOT_EQUALS.value)
            and expression.value_type
            not in (
                LiteralKind.NULL,
                LiteralKind.COLUMN,
                LiteralKind.FUNCTION,
                LiteralKind.PARAMETER,
            )
            and expression.value_range is not None
        ):
            value_str = str(expression.value)
            key = (expression.value_range.start, expression.value_range.end)
            if key not in emitted_ranges and not is_allowed_value(
                expression.value, col.values
            ):
                diags.append(
                    make_diag(
                        range=expression.value_range,
                        code=CODE_VALUE_NOT_ALLOWED,
                        severity="error",
                        message=f"unknown value: {value_str}",
                    )
                )
                emitted_ranges.add(key)
        if (
            expression.operator in (Operator.IN.value, Operator.NOT_IN.value)
            and expression.values is not None
            and expression.value_ranges is not None
        ):
            for i, v in enumerate(expression.values):
                if (
                    expression.values_types is not None
                    and i < len(expression.values_types)
                    and expression.values_types[i]
                    in (
                        LiteralKind.NULL,
                        LiteralKind.COLUMN,
                        LiteralKind.PARAMETER,
                    )
                ):
                    continue
                if i >= len(expression.value_ranges):
                    continue
                value_str = str(v)
                if is_allowed_value(v, col.values):
                    continue
                r = expression.value_ranges[i]
                key = (r.start, r.end)
                if key in emitted_ranges:
                    continue
                diags.append(
                    make_diag(
                        range=r,
                        code=CODE_VALUE_NOT_ALLOWED,
                        severity="error",
                        message=f"unknown value: {value_str}",
                    )
                )
                emitted_ranges.add(key)

    return diags


def _walk_and_check_permissive(
    schema: ColumnSchema, segments: List[str]
) -> Tuple[bool, bool]:
    """Walk a dotted path and report (resolved, parent_permissive).

    On full resolution, ``parent_permissive`` is False. On failure mid-walk,
    ``parent_permissive`` is True iff the deepest resolved parent is a
    JSON-family type (per :func:`type_permits_unknown_children`); callers
    use this to suppress unknown-column diagnostics for paths under
    semantically dynamic parents.
    """
    if not segments:
        return False, False
    col = schema.get(segments[0])
    if col is None:
        return False, False
    for i in range(1, len(segments)):
        if col.children is None:
            return False, type_permits_unknown_children(col.type)
        child = col.children.get(segments[i])
        if child is None:
            return False, type_permits_unknown_children(col.type)
        col = child
    return True, False


def _python_to_flyql_type(v: Any) -> Optional[Type]:
    # bool check MUST precede int check (bool is subclass of int in Python)
    if isinstance(v, bool):
        return Type.Bool
    if isinstance(v, int):
        return Type.Int
    if isinstance(v, float):
        return Type.Float
    if isinstance(v, str):
        return Type.String
    return None
