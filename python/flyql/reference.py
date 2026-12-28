"""The FlyQL reference for AI agents.

The text is generated from ``reference/reference.md.tmpl`` at the repo root
and is embedded in the package, so a host gets the reference of the FlyQL
version that it uses. The text is the same in Python, Go and JavaScript.
"""

from typing import List, Optional, Tuple

from .reference_generated import (
    REFERENCE_CONDITIONAL_LINES,
    REFERENCE_HEADER,
    REFERENCE_SECTIONS,
    TRANSFORMERS_TOKEN,
)
from .transformers import TransformerRegistry, default_registry

#: The ids that :func:`reference_section` accepts, in the order of the text.
REFERENCE_SECTION_IDS: Tuple[str, ...] = tuple(REFERENCE_SECTIONS)

_NOT_IN_FILTER = "Not valid in a filter."
_NOT_IN_COLUMNS = "Not valid in a columns expression."
#: The id of the section whose examples are columns expressions.
_COLUMNS_SECTION = "columns"


def _render_transformers(
    filter_registry: TransformerRegistry, columns_registry: TransformerRegistry
) -> str:
    names = set(columns_registry.names()) | set(filter_registry.names())
    lines = []
    for name in sorted(names):
        transformer = columns_registry.get(name)
        mark = ""
        if transformer is None:
            transformer = filter_registry.get(name)
            mark = _NOT_IN_COLUMNS
        elif filter_registry.get(name) is None:
            mark = _NOT_IN_FILTER
        if transformer is None:
            continue
        args = ", ".join(
            spec.type.value + ("" if spec.required else "?")
            for spec in transformer.arg_schema
        )
        signature = f"{name}({args})" if args else name
        line = (
            f"- `{signature}`: {transformer.input_type.value} -> "
            f"{transformer.output_type.value}."
        )
        if transformer.description:
            line += f" {transformer.description}"
        if mark:
            line += f" {mark}"
        lines.append(line)
    return "\n".join(lines)


def _drop_lines(section_id: str, text: str, registry: TransformerRegistry) -> str:
    """Remove each line that needs a transformer that the registry does not
    have, and the empty line that would then follow a different empty line
    or be at the end of the text."""
    conditional = REFERENCE_CONDITIONAL_LINES.get(section_id)
    if not conditional:
        return text
    kept: List[str] = []
    for line in text.split("\n"):
        if any(registry.get(name) is None for name in conditional.get(line, ())):
            continue
        if line == "" and kept and kept[-1] == "":
            continue
        kept.append(line)
    while kept and kept[-1] == "":
        kept.pop()
    return "\n".join(kept)


def _registries(
    registry: Optional[TransformerRegistry],
    columns_registry: Optional[TransformerRegistry],
) -> Tuple[TransformerRegistry, TransformerRegistry]:
    filter_registry = registry if registry is not None else default_registry()
    return (
        filter_registry,
        columns_registry if columns_registry is not None else filter_registry,
    )


def _section_text(
    section_id: str,
    filter_registry: TransformerRegistry,
    columns_registry: TransformerRegistry,
) -> str:
    registry = columns_registry if section_id == _COLUMNS_SECTION else filter_registry
    text = _drop_lines(section_id, REFERENCE_SECTIONS[section_id], registry)
    if TRANSFORMERS_TOKEN in text:
        text = text.replace(
            TRANSFORMERS_TOKEN,
            _render_transformers(filter_registry, columns_registry),
        )
    return text


def reference(
    registry: Optional[TransformerRegistry] = None,
    *,
    columns_registry: Optional[TransformerRegistry] = None,
) -> str:
    """Return the full FlyQL reference as Markdown text.

    If ``registry`` is given, the text lists the transformers of that
    registry in place of the built-in transformers, and has no example that
    uses a transformer that the registry does not have.

    ``columns_registry`` is for a host that has one set of transformers for
    filters and a different set for columns: it is the registry of the
    transformers that a columns expression accepts, and ``registry`` is then
    the registry for filters. The list has the transformers of the two
    registries, and a transformer that is in only one of them has a mark.
    """
    filter_registry, columns = _registries(registry, columns_registry)
    parts = [REFERENCE_HEADER]
    parts.extend(
        _section_text(section_id, filter_registry, columns)
        for section_id in REFERENCE_SECTION_IDS
    )
    return "\n\n".join(parts) + "\n"


def reference_section(
    section_id: str,
    registry: Optional[TransformerRegistry] = None,
    *,
    columns_registry: Optional[TransformerRegistry] = None,
) -> str:
    """Return the header and one section of the reference.

    ``section_id`` is one of :data:`REFERENCE_SECTION_IDS`. An unknown id
    raises ``ValueError``. ``registry`` and ``columns_registry`` are as in
    :func:`reference`.
    """
    if section_id not in REFERENCE_SECTIONS:
        valid = ", ".join(REFERENCE_SECTION_IDS)
        raise ValueError(f"unknown reference section {section_id!r} (valid: {valid})")
    filter_registry, columns = _registries(registry, columns_registry)
    text = _section_text(section_id, filter_registry, columns)
    return "\n\n".join([REFERENCE_HEADER, text]) + "\n"
