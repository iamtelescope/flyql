"""The FlyQL reference for AI agents.

The text is generated from ``reference/reference.md.tmpl`` at the repo root
and is embedded in the package, so a host gets the reference of the FlyQL
version that it uses. The text is the same in Python, Go and JavaScript.
"""

from typing import Optional, Tuple

from .reference_generated import (
    REFERENCE_HEADER,
    REFERENCE_SECTIONS,
    TRANSFORMERS_TOKEN,
)
from .transformers import TransformerRegistry, default_registry

#: The ids that :func:`reference_section` accepts, in the order of the text.
REFERENCE_SECTION_IDS: Tuple[str, ...] = tuple(REFERENCE_SECTIONS)


def _render_transformers(registry: TransformerRegistry) -> str:
    lines = []
    for name in sorted(registry.names()):
        transformer = registry.get(name)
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
        lines.append(line)
    return "\n".join(lines)


def _section_text(section_id: str, registry: Optional[TransformerRegistry]) -> str:
    text = REFERENCE_SECTIONS[section_id]
    if TRANSFORMERS_TOKEN in text:
        text = text.replace(
            TRANSFORMERS_TOKEN,
            _render_transformers(
                registry if registry is not None else default_registry()
            ),
        )
    return text


def reference(registry: Optional[TransformerRegistry] = None) -> str:
    """Return the full FlyQL reference as Markdown text.

    If ``registry`` is given, the text lists the transformers of that
    registry in place of the built-in transformers.
    """
    parts = [REFERENCE_HEADER]
    parts.extend(
        _section_text(section_id, registry) for section_id in REFERENCE_SECTION_IDS
    )
    return "\n\n".join(parts) + "\n"


def reference_section(
    section_id: str, registry: Optional[TransformerRegistry] = None
) -> str:
    """Return the header and one section of the reference.

    ``section_id`` is one of :data:`REFERENCE_SECTION_IDS`. An unknown id
    raises ``ValueError``.
    """
    if section_id not in REFERENCE_SECTIONS:
        valid = ", ".join(REFERENCE_SECTION_IDS)
        raise ValueError(f"unknown reference section {section_id!r} (valid: {valid})")
    return "\n\n".join([REFERENCE_HEADER, _section_text(section_id, registry)]) + "\n"
