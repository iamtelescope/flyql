#!/usr/bin/env python3
"""Generate the FlyQL reference for AI agents.

Run from repo root as `make generate-reference` (or directly via
`python reference/generate.py`). Sources:

    reference/reference.md.tmpl   the text, hand-written, one block per section
    reference/llms.txt.tmpl       the short index for the docs site
    reference/limits.json         size limits in bytes
    errors/registry.json          the `hint` field of each error entry
    python/pyproject.toml         the version
    python/flyql                  operators, functions, built-in transformers,
                                  and the parsers that check each example

Outputs:

    python/flyql/reference_generated.py
    javascript/packages/flyql/src/reference_generated.js
    golang/reference_generated.go
    docs/public/llms-full.txt     the full reference (also the parity fixture
                                  for the tests of the three languages)
    docs/public/llms.txt
    tests-data/reference/examples.json

Template rules:

  * `<!-- section: ID -->` starts a section. The text before the first marker
    is the header. The section ids are public API.
  * `@@VERSION@@` is replaced here. `@@ERRORS@@` is replaced here from the
    registry. `@@TRANSFORMERS@@` stays in the generated modules: each language
    replaces it at run time from a transformer registry, so a host can pass
    its own.
  * `@@NEEDS a,b@@ ` at the start of a text line: each language removes the
    line at run time if the transformer registry of the host does not have
    `a` and `b`. A line of an example block gets the same rule automatically
    from the transformers that the example uses.
  * Fenced blocks are examples, one per line. Text after two spaces and `# `
    is a comment.
      ```flyql               each line must parse as a filter
      ```flyql-columns       each line must parse as a columns expression
      ```flyql-fix           `WRONG => RIGHT`: WRONG must fail, RIGHT must parse
      ```flyql-trap          `WRONG => RIGHT`: both must parse (WRONG is valid
                             syntax with a different meaning)
      ```flyql-columns-fix   as flyql-fix, for a columns expression

Use `--check` to compare the outputs with the committed files without a
change to them (exit 1 on drift).
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import re
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
REFERENCE_DIR = REPO_ROOT / "reference"
TEMPLATE_PATH = REFERENCE_DIR / "reference.md.tmpl"
LLMS_TEMPLATE_PATH = REFERENCE_DIR / "llms.txt.tmpl"
LIMITS_PATH = REFERENCE_DIR / "limits.json"
REGISTRY_PATH = REPO_ROOT / "errors" / "registry.json"
PYPROJECT_PATH = REPO_ROOT / "python" / "pyproject.toml"
JS_PACKAGE_PATH = REPO_ROOT / "javascript" / "packages" / "flyql" / "package.json"

PY_OUT = REPO_ROOT / "python" / "flyql" / "reference_generated.py"
JS_OUT = (
    REPO_ROOT / "javascript" / "packages" / "flyql" / "src" / "reference_generated.js"
)
GO_OUT = REPO_ROOT / "golang" / "reference_generated.go"
LLMS_FULL_OUT = REPO_ROOT / "docs" / "public" / "llms-full.txt"
LLMS_OUT = REPO_ROOT / "docs" / "public" / "llms.txt"
EXAMPLES_OUT = REPO_ROOT / "tests-data" / "reference" / "examples.json"

# The section ids, in the order of the full text. Public API in all languages.
SECTION_IDS = ("filter", "columns", "dates", "errors")

VERSION_TOKEN = "@@VERSION@@"
ERRORS_TOKEN = "@@ERRORS@@"
TRANSFORMERS_TOKEN = "@@TRANSFORMERS@@"
NEEDS_TOKEN = "@@NEEDS"
NEEDS_RE = re.compile(r"^@@NEEDS ([a-z0-9_]+(?:,[a-z0-9_]+)*)@@ (.+)$", re.MULTILINE)

SECTION_RE = re.compile(r"^<!-- section: ([a-z_]+) -->[ \t]*$", re.MULTILINE)
FENCE_RE = re.compile(r"^```([a-z-]*)\n(.*?)^```[ \t]*$", re.MULTILINE | re.DOTALL)
COMMENT_RE = re.compile(r"\s{2,}# .*$")
FIX_SEPARATOR = "=>"

EXAMPLE_KINDS = {
    "flyql",
    "flyql-columns",
    "flyql-fix",
    "flyql-trap",
    "flyql-columns-fix",
}

COLUMNS_CAPABILITIES = {"transformers": True, "renderers": True}

GEN_HEADER_LINES = (
    "Code generated from reference/reference.md.tmpl — DO NOT EDIT.",
    "Run `make generate-reference` at the repo root to regenerate.",
)


def _load_errgen() -> Any:
    """Load errors/generate.py for its write-and-format helpers."""
    spec = importlib.util.spec_from_file_location(
        "flyql_errors_generate", REPO_ROOT / "errors" / "generate.py"
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


errgen = _load_errgen()
_fail = errgen._fail  # pylint: disable=protected-access

sys.path.insert(0, str(REPO_ROOT / "python"))


def _read_version() -> str:
    text = PYPROJECT_PATH.read_text(encoding="utf-8")
    project = text.split("[project]", 1)[1] if "[project]" in text else ""
    match = re.search(r'^version = "([^"]+)"', project, re.MULTILINE)
    if match is None:
        _fail("python/pyproject.toml: no version under [project]")
    assert match is not None
    version = match.group(1)
    js_version = json.loads(JS_PACKAGE_PATH.read_text(encoding="utf-8"))["version"]
    if js_version != version:
        _fail(
            f"version mismatch: python/pyproject.toml has {version}, "
            f"javascript/packages/flyql/package.json has {js_version}"
        )
    return version


def _split_template(text: str) -> tuple[str, dict[str, str]]:
    marks = list(SECTION_RE.finditer(text))
    if not marks:
        _fail("reference.md.tmpl: no `<!-- section: ID -->` marker")
    header = text[: marks[0].start()].strip()
    sections: dict[str, str] = {}
    for i, mark in enumerate(marks):
        end = marks[i + 1].start() if i + 1 < len(marks) else len(text)
        section_id = mark.group(1)
        if section_id in sections:
            _fail(f"reference.md.tmpl: section {section_id!r} occurs two times")
        sections[section_id] = text[mark.end() : end].strip()
    if tuple(sections) != SECTION_IDS:
        _fail(
            f"reference.md.tmpl: sections are {list(sections)}, "
            f"expected {list(SECTION_IDS)} in this order"
        )
    return header, sections


def _render_errors(registry: dict[str, Any]) -> str:
    categories = registry["categories"]

    def entries(category: str) -> list[tuple[str, dict[str, Any]]]:
        found = []
        for key, entry in categories[category]["errors"].items():
            hint = entry.get("hint", "")
            if not isinstance(hint, str):
                _fail(f"registry.json: {category} {key!r}: hint must be a string")
            if hint:
                found.append((key, entry))
        return found

    parts: list[str] = []
    for title, category in (
        ("Filter parse errors (errno, message)", "core_parser"),
        ("Columns parse errors (errno, message)", "columns_parser"),
    ):
        lines = [f"{title}:"]
        for key, entry in sorted(entries(category), key=lambda item: int(item[0])):
            lines.append(f"- {key} \"{entry['message']}\": {entry['hint']}")
        parts.append("\n".join(lines))

    lines = ["Validator codes:"]
    for key, entry in entries("validator"):
        lines.append(f"- `{key}`: {entry['hint']}")
    parts.append("\n".join(lines))
    return "\n\n".join(parts)


def _render_transformers() -> str:
    """The built-in transformer list. Each language has the same renderer in
    its reference module; the tests compare their output with llms-full.txt."""
    from flyql.transformers import default_registry

    registry = default_registry()
    lines = []
    for name in sorted(registry.names()):
        transformer = registry.get(name)
        assert transformer is not None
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


def _check_language_coverage(sections: dict[str, str]) -> None:
    """Each operator, boolean operator and function of the parser must be in
    the text, so a new one cannot ship without a line in the reference."""
    from flyql.core.constants import (
        KNOWN_FUNCTIONS,
        NOT_KEYWORD,
        BoolOperator,
        Operator,
    )

    missing = []
    for operator in Operator:
        if operator is Operator.TRUTHY:
            continue  # no token: a key alone
        if f"`{operator.value}`" not in sections["filter"]:
            missing.append(f"operator `{operator.value}` (section filter)")
    for word in [op.value for op in BoolOperator] + [NOT_KEYWORD]:
        if f"`{word}`" not in sections["filter"]:
            missing.append(f"keyword `{word}` (section filter)")
    for function in sorted(KNOWN_FUNCTIONS):
        if f"`{function}(" not in sections["dates"]:
            missing.append(f"function `{function}(...)` (section dates)")
    if missing:
        _fail("reference.md.tmpl does not describe: " + "; ".join(missing))


def _collect_examples(sections: dict[str, str]) -> dict[str, dict[str, list[str]]]:
    examples: dict[str, dict[str, list[str]]] = {
        "filter": {"valid": [], "invalid": []},
        "columns": {"valid": [], "invalid": []},
    }

    def add(group: str, kind: str, text: str) -> None:
        bucket = examples[group][kind]
        if text not in bucket:
            bucket.append(text)

    for section_id, text in sections.items():
        for fence in FENCE_RE.finditer(text):
            kind = fence.group(1)
            if kind not in EXAMPLE_KINDS:
                _fail(
                    f"section {section_id!r}: fenced block with info string "
                    f"{kind!r}; expected one of {sorted(EXAMPLE_KINDS)}"
                )
            group = "columns" if "columns" in kind else "filter"
            for raw in fence.group(2).splitlines():
                line = COMMENT_RE.sub("", raw).strip()
                if not line:
                    continue
                if kind in ("flyql", "flyql-columns"):
                    add(group, "valid", line)
                    continue
                if line.count(FIX_SEPARATOR) != 1:
                    _fail(
                        f"section {section_id!r}: line {raw!r} needs one "
                        f"`{FIX_SEPARATOR}` between the wrong and the correct form"
                    )
                wrong, right = (part.strip() for part in line.split(FIX_SEPARATOR))
                add(group, "valid" if kind == "flyql-trap" else "invalid", wrong)
                add(group, "valid", right)
    return examples


def _filter_transformer_names(text: str) -> set[str]:
    from flyql import parse as parse_filter

    names: set[str] = set()

    def walk(node: Any) -> None:
        if node is None:
            return
        if node.expression is not None:
            names.update(t.name for t in node.expression.key.transformers)
        walk(node.left)
        walk(node.right)

    walk(parse_filter(text).root)
    return names


def _columns_transformer_names(text: str) -> set[str]:
    from flyql.columns import parse as parse_columns

    names: set[str] = set()
    for column in parse_columns(text, capabilities=dict(COLUMNS_CAPABILITIES)):
        names.update(t["name"] for t in column.transformers)
    return names


def _extract_conditional_lines(
    sections: dict[str, str],
) -> dict[str, list[tuple[str, list[str]]]]:
    """Find the lines that need a transformer, and remove the NEEDS markers.

    A line of an example block needs each transformer that the example uses
    (for a `WRONG => RIGHT` line: that the forms that parse use). A text line
    with the marker `@@NEEDS a,b@@ ` needs the transformers `a` and `b`. Each
    language removes such a line at run time if the registry of the host does
    not have one of the transformers.
    """
    conditional: dict[str, list[tuple[str, list[str]]]] = {}

    for section_id in sections:
        found: dict[str, set[str]] = {}

        def strip_marker(match: re.Match[str]) -> str:
            line = match.group(2)
            found.setdefault(line, set()).update(match.group(1).split(","))
            return line

        text = NEEDS_RE.sub(strip_marker, sections[section_id])
        if NEEDS_TOKEN in text:
            _fail(
                f"section {section_id!r}: a {NEEDS_TOKEN} marker must be at the "
                "start of a line, as `@@NEEDS name,name@@ text`"
            )
        sections[section_id] = text

        for fence in FENCE_RE.finditer(text):
            kind = fence.group(1)
            if kind not in EXAMPLE_KINDS:
                continue  # _collect_examples reports it
            names_of = (
                _columns_transformer_names
                if "columns" in kind
                else _filter_transformer_names
            )
            for raw in fence.group(2).splitlines():
                line = COMMENT_RE.sub("", raw).strip()
                if not line:
                    continue
                if kind in ("flyql", "flyql-columns"):
                    forms = [line]
                else:
                    wrong, _, right = line.partition(FIX_SEPARATOR)
                    forms = [right.strip()]
                    if kind == "flyql-trap":
                        forms.append(wrong.strip())
                names: set[str] = set()
                for form in forms:
                    try:
                        names |= names_of(form)
                    except Exception:  # pylint: disable=broad-exception-caught
                        pass  # _verify_examples reports it
                if names:
                    found.setdefault(raw, set()).update(names)

        lines = text.split("\n")
        for line, names in found.items():
            if lines.count(line) != 1:
                _fail(
                    f"section {section_id!r}: the line {line!r} needs a "
                    "transformer and must occur one time in the section"
                )
        conditional[section_id] = [
            (line, sorted(found[line])) for line in lines if line in found
        ]
    return conditional


def _verify_examples(examples: dict[str, dict[str, list[str]]]) -> None:
    from flyql import parse as parse_filter
    from flyql.columns import parse as parse_columns

    def parses(group: str, text: str) -> bool:
        try:
            if group == "filter":
                parse_filter(text)
            else:
                parse_columns(text, capabilities=dict(COLUMNS_CAPABILITIES))
        except Exception:  # pylint: disable=broad-exception-caught
            return False
        return True

    problems = []
    for group, kinds in examples.items():
        for text in kinds["valid"]:
            if not parses(group, text):
                problems.append(f"{group}: must parse, but fails: {text}")
        for text in kinds["invalid"]:
            if parses(group, text):
                problems.append(f"{group}: must fail, but parses: {text}")
    if problems:
        _fail("reference examples are wrong:\n  " + "\n  ".join(problems))


def _assemble(header: str, parts: list[str]) -> str:
    return "\n\n".join([header] + parts) + "\n"


def _check_limits(header: str, rendered: dict[str, str]) -> None:
    limits = json.loads(LIMITS_PATH.read_text(encoding="utf-8"))
    if tuple(limits["sections"]) != SECTION_IDS:
        _fail(f"limits.json: sections must be {list(SECTION_IDS)} in this order")
    sizes = {
        section_id: len(_assemble(header, [text]).encode("utf-8"))
        for section_id, text in rendered.items()
    }
    total = len(_assemble(header, list(rendered.values())).encode("utf-8"))
    over = [
        f"section {section_id}: {size} > {limits['sections'][section_id]}"
        for section_id, size in sizes.items()
        if size > limits["sections"][section_id]
    ]
    if total > limits["total"]:
        over.append(f"total: {total} > {limits['total']}")
    if over:
        _fail(
            "the reference is larger than reference/limits.json permits (bytes): "
            + "; ".join(over)
        )
    report = ", ".join(f"{k}={v}" for k, v in sizes.items())
    print(f"sizes in bytes: total={total}, {report}", file=sys.stderr)


def _lines(text: str) -> list[str]:
    return text.split("\n")


def _quoted(line: str) -> str:
    # The template is ASCII (checked in main), so a JSON string literal is a
    # valid Python, JavaScript and Go string literal.
    return json.dumps(line)


Conditional = dict[str, list[tuple[str, list[str]]]]


def _render_python(
    version: str, header: str, sections: dict[str, str], conditional: Conditional
) -> str:
    def literal(text: str, indent: str) -> str:
        lines = _lines(text)
        out = []
        for i, line in enumerate(lines):
            suffix = "\\n" if i + 1 < len(lines) else ""
            out.append(f'{indent}{_quoted(line)[:-1]}{suffix}"\n')
        return "".join(out)

    parts = ['"""' + "\n".join(GEN_HEADER_LINES) + '"""\n\n']
    parts.append("from __future__ import annotations\n\n")
    parts.append(f"REFERENCE_VERSION = {_quoted(version)}\n\n")
    parts.append(f"TRANSFORMERS_TOKEN = {_quoted(TRANSFORMERS_TOKEN)}\n\n")
    parts.append("REFERENCE_HEADER = (\n" + literal(header, "    ") + ")\n\n")
    parts.append("REFERENCE_SECTIONS: dict[str, str] = {\n")
    for section_id, text in sections.items():
        parts.append(f"    {_quoted(section_id)}: (\n")
        parts.append(literal(text, "        "))
        parts.append("    ),\n")
    parts.append("}\n\n")
    parts.append(
        "# The lines that need a transformer: section id -> line -> names.\n"
        "REFERENCE_CONDITIONAL_LINES: dict[str, dict[str, tuple[str, ...]]] = {\n"
    )
    for section_id, entries in conditional.items():
        parts.append(f"    {_quoted(section_id)}: {{\n")
        for line, names in entries:
            names_text = "".join(f"{_quoted(name)}, " for name in names)
            parts.append(f"        {_quoted(line)}: ({names_text}),\n")
        parts.append("    },\n")
    parts.append("}\n")
    return "".join(parts)


def _render_js(
    version: str, header: str, sections: dict[str, str], conditional: Conditional
) -> str:
    def joined(text: str, indent: str) -> str:
        body = "".join(f"{indent}    {_quoted(line)},\n" for line in _lines(text))
        return f"[\n{body}{indent}].join('\\n')"

    parts = ["".join(f"// {line}\n" for line in GEN_HEADER_LINES) + "\n"]
    parts.append(f"export const REFERENCE_VERSION = {_quoted(version)}\n\n")
    parts.append(f"export const TRANSFORMERS_TOKEN = {_quoted(TRANSFORMERS_TOKEN)}\n\n")
    parts.append(f"export const REFERENCE_HEADER = {joined(header, '')}\n\n")
    parts.append("export const REFERENCE_SECTIONS = Object.freeze({\n")
    for section_id, text in sections.items():
        parts.append(f"    {section_id}: {joined(text, '    ')},\n")
    parts.append("})\n\n")
    parts.append(
        "// The lines that need a transformer: section id -> [line, names].\n"
        "export const REFERENCE_CONDITIONAL_LINES = Object.freeze({\n"
    )
    for section_id, entries in conditional.items():
        parts.append(f"    {section_id}: [\n")
        for line, names in entries:
            names_text = ", ".join(_quoted(name) for name in names)
            parts.append(f"        [{_quoted(line)}, [{names_text}]],\n")
        parts.append("    ],\n")
    parts.append("})\n")
    return "".join(parts)


def _render_go(
    version: str, header: str, sections: dict[str, str], conditional: Conditional
) -> str:
    def joined(text: str) -> str:
        body = "".join(f"\t{_quoted(line)},\n" for line in _lines(text))
        return "strings.Join([]string{\n" + body + '}, "\\n")'

    parts = ["".join(f"// {line}\n" for line in GEN_HEADER_LINES) + "\n"]
    parts.append('package flyql\n\nimport "strings"\n\n')
    parts.append(f"const referenceVersion = {_quoted(version)}\n\n")
    parts.append(
        f"const referenceTransformersToken = {_quoted(TRANSFORMERS_TOKEN)}\n\n"
    )
    parts.append(f"var referenceHeader = {joined(header)}\n\n")
    ids = ", ".join(_quoted(section_id) for section_id in sections)
    parts.append(f"var referenceSectionIDs = []string{{{ids}}}\n\n")
    parts.append("var referenceSections = map[string]string{\n")
    for section_id, text in sections.items():
        parts.append(f"{_quoted(section_id)}: {joined(text)},\n")
    parts.append("}\n\n")
    parts.append(
        "// referenceConditionalLines has the lines that need a transformer:\n"
        "// section id -> line -> names.\n"
        "var referenceConditionalLines = map[string]map[string][]string{\n"
    )
    for section_id, entries in conditional.items():
        parts.append(f"{_quoted(section_id)}: {{\n")
        for line, names in entries:
            names_text = ", ".join(_quoted(name) for name in names)
            parts.append(f"{_quoted(line)}: {{{names_text}}},\n")
        parts.append("},\n")
    parts.append("}\n")
    return "".join(parts)


def _write_plain(path: Path, contents: str, *, check_only: bool) -> bool:
    if check_only:
        return path.exists() and path.read_text(encoding="utf-8") == contents
    errgen._atomic_write(path, contents)  # pylint: disable=protected-access
    return True


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "--check",
        action="store_true",
        help="Do not modify files; exit 1 if a committed output differs.",
    )
    args = ap.parse_args()

    version = _read_version()
    template = TEMPLATE_PATH.read_text(encoding="utf-8")
    if not template.isascii():
        _fail("reference.md.tmpl must be ASCII")
    header, sections = _split_template(template)

    if VERSION_TOKEN not in header:
        _fail(f"reference.md.tmpl: the header must have {VERSION_TOKEN}")
    header = header.replace(VERSION_TOKEN, version)
    if sections["errors"].count(ERRORS_TOKEN) != 1:
        _fail(f"reference.md.tmpl: section errors must have one {ERRORS_TOKEN}")
    if sections["columns"].count(TRANSFORMERS_TOKEN) != 1:
        _fail(f"reference.md.tmpl: section columns must have one {TRANSFORMERS_TOKEN}")

    registry = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
    sections["errors"] = sections["errors"].replace(
        ERRORS_TOKEN, _render_errors(registry)
    )
    for section_id, text in sections.items():
        if not text.isascii():
            _fail(f"section {section_id!r} is not ASCII (check registry hints)")
        for token in (VERSION_TOKEN, ERRORS_TOKEN):
            if token in text:
                _fail(f"section {section_id!r}: {token} is not permitted here")

    _check_language_coverage(sections)
    conditional = _extract_conditional_lines(sections)
    examples = _collect_examples(sections)
    _verify_examples(examples)

    # The full text with the built-in transformers, as each language returns it.
    rendered = dict(sections)
    rendered["columns"] = rendered["columns"].replace(
        TRANSFORMERS_TOKEN, _render_transformers()
    )
    _check_limits(header, rendered)
    full_text = _assemble(header, list(rendered.values()))

    llms = LLMS_TEMPLATE_PATH.read_text(encoding="utf-8").replace(
        VERSION_TOKEN, version
    )
    examples_json = json.dumps(examples, indent=2) + "\n"

    drift = []
    code_targets = [
        (PY_OUT, _render_python(version, header, sections, conditional), "py"),
        (JS_OUT, _render_js(version, header, sections, conditional), "js"),
        (GO_OUT, _render_go(version, header, sections, conditional), "go"),
    ]
    for path, contents, formatter in code_targets:
        ok = errgen._write_and_format(  # pylint: disable=protected-access
            path, contents, formatter, check_only=args.check
        )
        if not ok:
            drift.append(path)
    for path, contents in (
        (LLMS_FULL_OUT, full_text),
        (LLMS_OUT, llms),
        (EXAMPLES_OUT, examples_json),
    ):
        if not _write_plain(path, contents, check_only=args.check):
            drift.append(path)

    if args.check:
        if drift:
            for path in drift:
                print(f"DRIFT: {path.relative_to(REPO_ROOT)}", file=sys.stderr)
            print(
                "error: the reference outputs are out of date. "
                "Run `make generate-reference`.",
                file=sys.stderr,
            )
            sys.exit(1)
        print("OK: reference outputs match the sources.")
    else:
        for path, _contents, _formatter in code_targets:
            print(f"wrote {path.relative_to(REPO_ROOT)}")
        for path in (LLMS_FULL_OUT, LLMS_OUT, EXAMPLES_OUT):
            print(f"wrote {path.relative_to(REPO_ROOT)}")


if __name__ == "__main__":
    main()
