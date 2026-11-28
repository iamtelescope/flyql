"""Nested columns in the SQL generators, for the three dialects.

The shared cases of ``tests-data/generators/<dialect>/nested.json`` and
``select_nested.json`` are the acceptance test. The other tests mirror
``golang/generators/postgresql/nested_test.go``.
"""

import json
from pathlib import Path
from typing import Any, Dict, List, Optional

import pytest

from flyql.core.column import Column as FlyQLColumn
from flyql.core.column import ColumnSchema
from flyql.core.parser import parse
from flyql.core.tree import Node
from flyql.core.validator import CODE_UNKNOWN_COLUMN, diagnose
from flyql.flyql_type import Type
from flyql.generators import _nested
from flyql.generators import clickhouse as ch_package
from flyql.generators import postgresql as pg_package
from flyql.generators import starrocks as sr_package
from flyql.generators.clickhouse import column as ch_column
from flyql.generators.clickhouse import generator as ch_generator
from flyql.generators.postgresql import column as pg_column
from flyql.generators.postgresql import generator as pg_generator
from flyql.generators.starrocks import column as sr_column
from flyql.generators.starrocks import generator as sr_generator

TESTS_DATA_DIR = (
    Path(__file__).parent.parent.parent.parent / "tests-data" / "generators"
)

DIALECTS: Dict[str, Any] = {
    "postgresql": (pg_column.Column, pg_generator),
    "clickhouse": (ch_column.Column, ch_generator),
    "starrocks": (sr_column.Column, sr_generator),
}


DIALECT_PACKAGES: Dict[str, Any] = {
    "postgresql": pg_package,
    "clickhouse": ch_package,
    "starrocks": sr_package,
}


def load_json(dialect: str, filename: str) -> Any:
    with open(TESTS_DATA_DIR / dialect / filename) as f:
        return json.load(f)


def column_from_definition(column_class: Any, definition: Dict[str, Any]) -> Any:
    """Build a dialect column from a plain definition, with its children."""
    return column_class(
        definition["name"],
        definition.get("type"),
        definition.get("values"),
        raw_identifier=definition.get("raw_identifier", ""),
        children=[
            column_from_definition(column_class, child)
            for child in definition.get("children", [])
        ],
    )


def load_flat_columns(dialect: str) -> Dict[str, Any]:
    column_class = DIALECTS[dialect][0]
    return {
        name: column_from_definition(column_class, definition)
        for name, definition in load_json(dialect, "columns.json")["columns"].items()
    }


def load_nested_columns(dialect: str) -> Dict[str, Any]:
    """The flat test columns plus the nested columns of nested_columns.json."""
    column_class = DIALECTS[dialect][0]
    columns = load_flat_columns(dialect)
    nested = load_json(dialect, "nested_columns.json")["columns"]
    for name, definition in nested.items():
        columns[name] = column_from_definition(column_class, definition)
    return columns


def nested_cases(filename: str) -> List[Any]:
    params = []
    for dialect in DIALECTS:
        tests = load_json(dialect, filename)["tests"]
        if not tests:
            raise AssertionError(f"{dialect}/{filename} has no tests")
        for tc in tests:
            params.append(pytest.param(dialect, tc, id=f"{dialect}:{tc['name']}"))
    return params


def first_expression(node: Optional[Node]) -> Any:
    """The first expression of a tree, in the order of the walk."""
    if node is None:
        return None
    if node.expression is not None:
        return node.expression
    return first_expression(node.left) or first_expression(node.right)


def check_error(tc: Dict[str, Any], exc_info: Any) -> None:
    assert tc.get("expected_error_contains", "") in str(exc_info.value)


@pytest.fixture(params=list(DIALECTS))
def dialect(request: Any) -> Any:
    return request.param


@pytest.mark.parametrize("dialect_name,tc", nested_cases("nested.json"))
def test_nested_where(dialect_name: str, tc: Dict[str, Any]) -> None:
    generator = DIALECTS[dialect_name][1]
    columns = load_nested_columns(dialect_name)
    root = parse(tc["input"]).root
    if tc["expected_result"] == "error":
        with pytest.raises(Exception) as exc_info:
            generator.to_sql_where(root, columns)
        check_error(tc, exc_info)
        return
    assert generator.to_sql_where(root, columns) == tc["expected_sql"]


@pytest.mark.parametrize("dialect_name,tc", nested_cases("select_nested.json"))
def test_nested_select(dialect_name: str, tc: Dict[str, Any]) -> None:
    generator = DIALECTS[dialect_name][1]
    columns = load_nested_columns(dialect_name)
    if tc["expected_result"] == "error":
        with pytest.raises(Exception) as exc_info:
            generator.to_sql_select(tc["input"], columns)
        check_error(tc, exc_info)
        return
    assert generator.to_sql_select(tc["input"], columns).sql == tc["expected_sql"]


def test_nested_does_not_change_the_column_map(dialect: str) -> None:
    generator = DIALECTS[dialect][1]
    columns = load_nested_columns(dialect)
    before = dict(columns)
    root = parse("subject.kind = 'user' and subject.owner.id = 1").root
    generator.to_sql_where(root, columns)
    generator.to_sql_select("subject.kind", columns)
    generator.expression_to_sql_where(first_expression(root), columns)
    assert columns == before
    assert "subject.kind" not in columns


def test_expand_columns_keeps_a_flat_map(dialect: str) -> None:
    # A map with no nested column is used as it is: no copy for flat schemas.
    flat = load_flat_columns(dialect)
    assert _nested.expand_columns(flat) is flat


def test_expand_columns_adds_the_dotted_paths(dialect: str) -> None:
    columns = load_nested_columns(dialect)
    expanded = _nested.expand_columns(columns)
    assert expanded is not columns
    owner = next(c for c in columns["subject"].children if c.match_name == "owner")
    assert expanded["subject.owner"] is owner
    assert expanded["subject.owner.id"] is owner.children[0]
    assert expanded["subject"] is columns["subject"]


def test_nested_explicit_dotted_entry_wins(dialect: str) -> None:
    column_class, generator = DIALECTS[dialect]
    columns = load_nested_columns(dialect)
    columns["resource.kind"] = column_class(
        "kind", columns["message"].raw_type, raw_identifier="explicit.kind"
    )
    assert generator.to_sql_select("resource.kind", columns).sql == "explicit.kind"
    sql = generator.to_sql_where(parse("resource.kind = 'x'").root, columns)
    assert sql.startswith("explicit.kind ")


def test_nested_single_expression_api(dialect: str) -> None:
    generator = DIALECTS[dialect][1]
    columns = load_nested_columns(dialect)
    root = parse("subject.owner.id = 7").root
    expression = first_expression(root)
    key = expression.key
    want = generator.to_sql_where(root, columns)
    assert generator.expression_to_sql_where(expression, columns) == want
    # The generator must not change the expression of the caller.
    assert expression.key is key
    assert key.segments == ["subject", "owner", "id"]
    assert key.quoted_segments == [False, False, False]
    assert key.is_segmented is True


def test_nested_falsy_api(dialect: str) -> None:
    # `not <truthy>` goes to the falsy function directly, not through the
    # function for one expression. Both paths must resolve the key.
    generator = DIALECTS[dialect][1]
    columns = load_nested_columns(dialect)
    root = parse("not subject.name").root
    expression = first_expression(root)
    want = generator.to_sql_where(root, columns)
    assert "coalesce(u.username, g.slug)" in want
    assert generator.falsy_expression_to_sql_where(expression, columns) == want
    assert expression.key.segments == ["subject", "name"]

    with pytest.raises(Exception) as exc_info:
        generator.to_sql_where(parse("not subject.foo").root, columns)
    assert str(exc_info.value) == "unknown column: subject.foo"
    with pytest.raises(Exception) as exc_info:
        generator.to_sql_where(parse("not subject").root, columns)
    assert str(exc_info.value).startswith("subject has columns of its own: kind, ")


def test_nested_columns_bridge_to_the_flyql_schema(dialect: str) -> None:
    columns = load_nested_columns(dialect)
    to_flyql_schema = DIALECT_PACKAGES[dialect].to_flyql_schema
    schema = to_flyql_schema(
        [columns[name] for name in ("subject", "resource", "message")]
    )
    assert isinstance(schema, ColumnSchema)

    kind = schema.resolve(["subject", "kind"])
    assert kind is not None
    assert kind.type == Type.String
    assert kind.values == ["user", "group", "service_account"]
    owner_id = schema.resolve(["subject", "owner", "id"])
    assert owner_id is not None and owner_id.type == Type.Int
    subject = schema.resolve(["subject"])
    assert subject is not None and subject.is_nested
    assert schema.resolve(["subject", "foo"]) is None
    assert schema.resolve(["message"]) is not None

    def codes(query: str) -> List[str]:
        return [d.code for d in diagnose(parse(query).root, schema)]

    assert codes("subject.kind = 'user'") == []
    assert codes("subject.owner.id = 1") == []
    assert codes("subject.foo = 1") == [CODE_UNKNOWN_COLUMN]


def test_group_column_has_no_type(dialect: str) -> None:
    column_class = DIALECTS[dialect][0]
    group = column_class("subject", children=[column_class("kind", "String")])
    assert group.raw_type == ""
    assert group.flyql_type == Type.Unknown
    assert [child.match_name for child in group.children] == ["kind"]
    assert column_class("flat", "String").children == []


def test_nested_columns_built_directly(dialect: str) -> None:
    # A column built with the constructor (not from a definition) can have
    # children.
    column_class, generator = DIALECTS[dialect]
    message_type = load_flat_columns(dialect)["message"].raw_type
    leaf = column_class("kind", message_type, raw_identifier="t.kind")
    columns = {"subject": column_class("subject", children=[leaf])}
    assert generator.to_sql_select("subject.kind", columns).sql == "t.kind"
    sql = generator.to_sql_where(parse("subject.kind = 'x'").root, columns)
    assert sql.startswith("t.kind ")


def test_clickhouse_child_matches_by_definition_name() -> None:
    # The ClickHouse Column.name is the escaped SQL identifier. A child is
    # found by the name of its definition, and the errors use that name.
    group = ch_column.Column(
        "subject",
        children=[ch_column.Column("1st", "String"), ch_column.Column("b", "String")],
    )
    assert group.children[0].name == "`1st`"
    columns = {"subject": group}
    assert ch_generator.to_sql_select("subject.1st", columns).sql == "`1st`"
    sql = ch_generator.to_sql_where(parse("subject.1st = 'x'").root, columns)
    assert sql.startswith("`1st` ")
    with pytest.raises(Exception) as exc_info:
        ch_generator.to_sql_select("subject", columns)
    assert str(exc_info.value) == "subject has columns of its own: 1st, b"


def test_flyql_schema_bridge_for_flat_columns(dialect: str) -> None:
    columns = load_flat_columns(dialect)
    schema = DIALECT_PACKAGES[dialect].to_flyql_schema(columns.values())
    message = schema.resolve(["message"])
    assert message is not None
    assert message.type == Type.String
    assert not message.is_nested
    assert schema.resolve(["no_such_column"]) is None
    assert [d.code for d in diagnose(parse("message = 'x'").root, schema)] == []
    assert [d.code for d in diagnose(parse("nope = 'x'").root, schema)] == [
        CODE_UNKNOWN_COLUMN
    ]
