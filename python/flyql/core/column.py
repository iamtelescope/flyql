"""Canonical Column and ColumnSchema used by the validator.

Dialect-specific generators have their own opaque Column classes; use the
dialect's ``to_flyql_schema`` helper to bridge from a dialect column list
to a :class:`ColumnSchema`.
"""

from typing import Any, Dict, List, Optional

from flyql.core.exceptions import FlyqlError
from flyql.flyql_type import Type, parse_flyql_type, type_permits_unknown_children


class Column:
    """The canonical, schema-aware column type used by the validator.

    ``column_type`` (NOT ``type``) is the parameter name because ``type``
    is a Python builtin and shadowing it inside ``__init__`` would
    generate pylint warnings and risk silent bugs. See Tech Decision #15.
    """

    def __init__(
        self,
        name: str,
        column_type: Type,
        values: Optional[List[str]] = None,
        display_name: str = "",
        raw_identifier: str = "",
        match_name: Optional[str] = None,
        suggest: bool = True,
        children: Optional[Dict[str, "Column"]] = None,
        tz: str = "",
        unit: str = "",
        value_type: Optional[Type] = None,
    ) -> None:
        self.name = name
        self.type: Type = column_type
        self.values = values or []
        self.display_name = display_name
        self.raw_identifier = raw_identifier
        self.match_name = match_name if match_name is not None else name
        self.suggest = suggest
        self.children = children
        self.tz = tz
        self.unit = unit
        # Type of the values of a Map column, set by the host
        # (Map(String, String) gives Type.String). None = not known, no check.
        self.value_type: Optional[Type] = value_type

    @property
    def is_nested(self) -> bool:
        return self.children is not None

    def with_raw_identifier(self, identifier: str) -> "Column":
        self.raw_identifier = identifier
        return self

    def as_dict(self) -> Dict[str, Any]:
        """Serialize this Column to a plain dict for round-trip with
        :meth:`ColumnSchema.from_plain_object`. Empty-valued optional
        fields (``tz``, ``unit``, empty ``values``, missing ``children``)
        are omitted so the output stays minimal."""
        result: Dict[str, Any] = {"type": self.type.value}
        if self.values:
            result["values"] = list(self.values)
        if self.display_name:
            result["display_name"] = self.display_name
        if self.raw_identifier:
            result["raw_identifier"] = self.raw_identifier
        if self.match_name and self.match_name != self.name:
            result["match_name"] = self.match_name
        if not self.suggest:
            result["suggest"] = self.suggest
        if self.children is not None:
            result["children"] = {k: c.as_dict() for k, c in self.children.items()}
        if self.tz:
            result["tz"] = self.tz
        if self.unit:
            result["unit"] = self.unit
        if self.value_type is not None:
            result["value_type"] = self.value_type.value
        return result


class ColumnSchema:
    """Wraps a set of columns with lookup by name and by nested path. The names
    are case-sensitive, as in the SQL generators: ``Name`` and ``name`` are
    different columns."""

    def __init__(self, columns: Dict[str, "Column"]) -> None:
        self._columns = columns

    @property
    def columns(self) -> Dict[str, "Column"]:
        return self._columns

    def get(self, name: str) -> Optional["Column"]:
        return self._columns.get(name)

    def resolve(self, segments: List[str]) -> Optional["Column"]:
        """Walk nested column tree by segments.
        Returns None if any segment is unresolvable."""
        if not segments:
            return None
        col = self.get(segments[0])
        for seg in segments[1:]:
            if col is None or col.children is None:
                return None
            col = col.children.get(seg)
        return col

    def has_path(self, segments: List[str]) -> bool:
        """Report if a record of this schema can have the path. A column that
        has no list of its children accepts any path below it."""
        if self.get(".".join(segments)) is not None:
            return True
        col = self.get(segments[0]) if segments else None
        for seg in segments[1:]:
            if col is None:
                return False
            child = (col.children or {}).get(seg)
            if child is None:
                return type_permits_unknown_children(col.type) or (
                    col.type in (Type.Array, Type.Struct) and not col.children
                )
            col = child
        return col is not None

    @classmethod
    def from_columns(cls, columns: List["Column"]) -> "ColumnSchema":
        """Build a ColumnSchema from a flat Column list, keyed by match_name."""
        m: Dict[str, Column] = {}
        for c in reversed(columns):
            m[c.match_name] = c
        return cls(m)

    @classmethod
    def from_plain_object(cls, obj: Dict[str, Any]) -> "ColumnSchema":
        """Recursively convert ``{name: {type, children, suggest, values, jsonstring}}``
        dicts.

        Strict mode: an unknown ``type`` value raises :class:`FlyqlError`.
        The legacy key ``normalized_type`` is detected and raises a
        targeted migration error pointing at
        ``docs.flyql.dev/advanced/column-types``.
        """
        m: Dict[str, Column] = {}
        for name, raw in obj.items():
            col = _column_from_plain_object(name, raw)
            if col is not None:
                m[name] = col
        return cls(m)


def _column_from_plain_object(name: str, raw: Any) -> Optional[Column]:
    if not isinstance(raw, dict):
        return None
    if "normalized_type" in raw:
        raise FlyqlError(
            f"column {name!r}: 'normalized_type' field has been renamed to 'type' "
            "in canonical column JSON; see migration guide at "
            "docs.flyql.dev/advanced/column-types"
        )
    if "jsonstring" in raw:
        raise FlyqlError(
            f"column {name!r}: the 'jsonstring' boolean field has been removed; "
            "declare the column with 'type': 'jsonstring' instead; "
            "see migration guide at docs.flyql.dev/advanced/column-types"
        )
    children: Optional[Dict[str, Column]] = None
    if "children" in raw and isinstance(raw["children"], dict):
        children = {}
        for child_name, child_raw in raw["children"].items():
            child = _column_from_plain_object(child_name, child_raw)
            if child is not None:
                children[child_name] = child
    type_str = raw.get("type", "")
    column_type = parse_flyql_type(type_str) if type_str else Type.Unknown
    value_type: Optional[Type] = None
    value_type_str = raw.get("value_type", "")
    if isinstance(value_type_str, str) and value_type_str:
        try:
            value_type = parse_flyql_type(value_type_str)
        except FlyqlError as err:
            raise FlyqlError(f"column {name!r}: value_type: {err}") from err
    return Column(
        name=name,
        column_type=column_type,
        values=raw.get("values", []),
        suggest=raw.get("suggest", True),
        match_name=name,
        children=children,
        tz=raw.get("tz", ""),
        unit=raw.get("unit", ""),
        value_type=value_type,
    )
