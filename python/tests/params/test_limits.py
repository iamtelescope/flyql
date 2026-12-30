"""The cost of a bind and of a deep path, the limits of templates, and the rule
for the names of parameters."""

import pytest

from flyql import (
    Column,
    ColumnRef,
    ColumnSchema,
    FlyqlError,
    Modifier,
    Type,
    bind_params,
    default_modifier_registry,
    diagnose,
    parameters,
    parse,
)
from flyql.columns import bind_params as bind_columns
from flyql.columns import parse as parse_columns
from flyql.columns.exceptions import ParserError
from flyql.core.key import parse_key
from flyql.generators.clickhouse import generator as clickhouse
from flyql.generators.postgresql import generator as postgresql
from flyql.generators.starrocks import generator as starrocks
from flyql.matcher import Evaluator, Record
from tests.core.test_long_tokens import _assert_linear

from .helpers import PARAMS_DIR, load_cases, with_markers

import json

DIAGNOSE = json.loads((PARAMS_DIR / "diagnose.json").read_text(encoding="utf-8"))


def _bind_filter(text, params):
    root = parse(f"a = '{text}'").root
    bind_params(root, params, interpolate=True)
    return root.left.expression.value


def _bind_column(text, params):
    columns = parse_columns(f"a|f('{text}')", capabilities={"transformers": True})
    bind_columns(columns, params, interpolate=True)
    return columns[0].transformers[0]["arguments"][0]


BINDS = [_bind_filter, _bind_column]


@pytest.mark.parametrize("bind", BINDS)
def test_limit_of_references(bind):
    assert bind("${x}" * 1000, {"x": "ab"}) == "ab" * 1000
    with pytest.raises(FlyqlError, match="too many template references: the limit"):
        bind("${x}" * 1001, {"x": ""})


@pytest.mark.parametrize("bind", BINDS)
def test_limit_of_text(bind):
    # The limit is in code points, and it is not for the text of the query.
    text = "😀" * 100_000
    assert bind("y" + "${x}" * 10, {"x": text}) == "y" + text * 10
    with pytest.raises(FlyqlError, match="template values are too long: the limit"):
        bind("${x}" * 10 + "${y}", {"x": text, "y": "a"})


def test_limits_are_for_the_full_query():
    query = " or ".join(["a = '" + "${x}" * 251 + "'"] * 4)
    with pytest.raises(FlyqlError, match="too many template references"):
        bind_params(parse(query).root, {"x": ""}, interpolate=True)
    modifiers = default_modifier_registry()
    modifiers.register(Modifier("csv", True, ",".join))
    with pytest.raises(FlyqlError, match="template values are too long"):
        bind_params(
            parse("a in ['${x:csv}', '${x:csv}']").root,
            {"x": ["a" * 600_000]},
            interpolate=True,
            modifiers=modifiers,
        )


@pytest.mark.parametrize("operator", ["=", "like", "~"])
def test_template_with_a_long_value_is_linear(operator):
    def bind(value):
        root = parse(f"a {operator} '${{x}}z${{y}}'").root
        bind_params(root, {"x": value, "y": "!"}, interpolate=True)

    _assert_linear(bind, lambda n: "\\" * (n // 2))


def test_long_template_is_linear():
    def enumerate_parameters(text):
        parameters(parse(f"a = '{text}'").root, interpolate=True)

    _assert_linear(enumerate_parameters, lambda n: "é${x}" * (n // 5))


SCHEMA = ColumnSchema({"a": Column("a", Type.String), "b": Column("b", Type.JSON)})
DIALECTS = [(clickhouse, "String"), (postgresql, "text"), (starrocks, "STRING")]


@pytest.mark.parametrize("left", [True, False])
@pytest.mark.parametrize("module, text", DIALECTS)
def test_deep_path_in_sql_is_linear(module, text, left):
    columns = {
        "a": module.Column("a", text),
        "b": module.Column("b", "jsonb" if module is postgresql else "JSON"),
    }
    # The parse is out of the measurement.
    path = {n: "b" + ".x" * (n // 10) for n in (10_000, 80_000)}
    trees = {
        value: parse(f"{value} = 'q'" if left else f"a = {value}").root
        for value in path.values()
    }
    _assert_linear(lambda p: module.to_sql_where(trees[p], columns), path.__getitem__)


def test_deep_path_in_the_matcher_is_linear():
    path = {n: "b" + ".x" * (n // 10) for n in (10_000, 80_000)}
    trees = {value: parse(f"a = {value}").root for value in path.values()}
    evaluator = Evaluator(columns=SCHEMA)
    record = Record({"a": "h", "b": {}})
    _assert_linear(lambda p: evaluator.evaluate(trees[p], record), path.__getitem__)


@pytest.mark.parametrize("module, text", DIALECTS)
def test_deep_path_finds_the_longest_name(module, text):
    long_name = "b" + ".x" * 9
    columns = {
        name: module.Column(name, text, raw_identifier=f"c{i}")
        for i, name in enumerate(["b", "b.x", long_name])
    }
    assert module.to_sql_where(parse(f"b = {long_name}").root, columns) == "c0 = c2"


NAMES = ["x", "_x1", "X_9", "1", "12", "0", "00", "1a", "имя", "xé", "é1", "١", "1١"]
NAMES += ["x-y", "x.y", "", "ª", "x²", "名", "x\u200d"]


@pytest.mark.parametrize("name", NAMES)
def test_one_rule_for_the_names(name):
    """A value and an argument of a transformer accept the same names."""

    def result(read):
        try:
            return read()
        except FlyqlError as err:
            return getattr(err, "errno", None)

    for form in (f"${name}", f"${{{name}}}"):
        value = result(lambda f=form: parse(f"a = {f}").root.left.expression.value)
        argument = result(
            lambda f=form: parse(f"a|f({f}) = 1")
            .root.left.expression.key.transformers[0]
            .arguments[0]
        )
        assert value == argument, form


@pytest.mark.parametrize(
    "query, position",
    [("a = $имя", 5), ("a = $xя1", 6), ("a = ${xя}", 7), ("a in [$я]", 7)],
)
def test_position_of_the_wrong_character(query, position):
    with pytest.raises(FlyqlError) as exc_info:
        parse(query)
    assert exc_info.value.errno == 5
    assert exc_info.value.range.start == position
    # The position in an argument is relative to the key.
    with pytest.raises(FlyqlError) as exc_info:
        parse_key("a|f($xя)")
    assert exc_info.value.range.start == 6


@pytest.mark.parametrize("case", load_cases("diagnose"))
def test_diagnose_after_the_bind(case):
    root = parse(case["input"]).root
    bind_params(root, with_markers(case["params"]))
    schema = ColumnSchema.from_plain_object(DIAGNOSE["schema"])
    found = [[d.code, d.range.start, d.range.end] for d in diagnose(root, schema)]
    assert found == case["expected_codes"]


LIST_LIMIT = "too many items in list parameters: the limit is 100000"
TEXT_LIMIT = "parameter values are too long: the limit is 10000000 characters"


@pytest.mark.parametrize("interpolate", [False, True])
def test_limit_of_list_items(interpolate):
    def bind(query, **params):
        return bind_params(parse(query).root, params, interpolate=interpolate)

    ids = [0] * 50_000
    assert bind("a in $x", x=ids * 2) is not None
    assert bind("a in $x or a not in $x", x=ids) is not None
    assert bind("a in $x or a not in $y", x=ids, y=ids) is not None
    for query, params in [
        ("a in $x", {"x": ids * 2 + [0]}),
        ("a in $x or a not in $x or b in $x", {"x": ids}),
        ("a in $x or a not in $y or b in $z", {"x": ids, "y": ids, "z": [0]}),
    ]:
        with pytest.raises(FlyqlError, match=LIST_LIMIT):
            bind(query, **params)


@pytest.mark.parametrize("value", [[1e308] * 1000, [-1e-300] * 1000, [10**4000] * 100])
def test_limit_of_long_numbers(value):
    root = parse(" or ".join(["a in $x"] * 100)).root
    with pytest.raises(FlyqlError, match=TEXT_LIMIT):
        bind_params(root, {"x": value})


def test_limit_of_column_names():
    # The names are counted before they are parsed.
    long_name = ColumnRef("k" * 10_000_001)
    refs = [ColumnRef("j." + "k" * 100_000)] * 101
    for query, value in [("a = $x", long_name), ("a in $x", refs)]:
        with pytest.raises(FlyqlError, match=TEXT_LIMIT):
            bind_params(parse(query).root, {"x": value})


def test_wrong_argument_has_its_usual_error():
    columns = {"a": clickhouse.Column("a", "String")}
    with pytest.raises(FlyqlError, match="transformer chain type error"):
        clickhouse.to_sql_where(parse("a|len|split(5) = 'x'").root, columns)


def test_limit_of_value_text():
    # The limit is in code points.
    text = "😀" * 1_000_000
    query = " or ".join(["a = $x"] * 10)
    assert bind_params(parse(query).root, {"x": text}) is not None
    for extra in ("a = $y", "a in $z", "a in [$y]", "a|f($y) = 1"):
        params = {"x": text, "y": "a", "z": ["a"]}
        with pytest.raises(FlyqlError, match=TEXT_LIMIT):
            bind_params(parse(f"{query} or {extra}").root, params, allow_unused=True)


# The longest chain of casts that each dialect accepts.
CASTS = [
    (clickhouse, "String", ["float"] * 6),
    (postgresql, "text", ["float"] * 3),
    (starrocks, "STRING", ["float"] * 4),
    (postgresql, "text", ["int", "tofloat", "float"]),
]


@pytest.mark.parametrize("module, text, casts", CASTS)
def test_limit_of_casts(module, text, casts):
    columns = {"a": module.Column("a", text)}
    message = "too many transformers: the SQL has the column more than 100 times"
    chain = "|".join(["a", *casts])
    for value in ("a|float", chain):
        assert module.to_sql_where(parse(f"{value} = 0").root, columns)
        assert module.to_sql_select(value, columns).sql
    # Without the limit, the last chain does not end.
    for value in (f"{chain}|toint|tofloat", chain + "|float" * 90):
        for query in (f"{value} = 0", f"{value} in [1]", value, f"not {value}"):
            with pytest.raises(FlyqlError, match=message):
                module.to_sql_where(parse(query).root, columns)
        with pytest.raises(FlyqlError, match=message):
            module.to_sql_select(value, columns)


def test_limit_of_transformer_sql():
    def columns(raw_identifier=""):
        return {"a": postgresql.Column("a", "text", raw_identifier=raw_identifier)}

    def where(count):
        return parse(" or ".join(["a|float|float|float = 0"] * count)).root

    message = "transformers make too much SQL: the limit is 1000000 characters"
    # A bare condition and `not has` write the chain two times.
    long = columns("x" * 2000)
    once = parse(" or ".join(["a|float|float = 0"] * 20)).root
    assert postgresql.to_sql_where(once, long)
    for form in ("{}", "not {}", "{} not has 'x'"):
        condition = form.format("a|float|float")
        assert postgresql.to_sql_where(parse(" or ".join([condition] * 10)).root, long)
        with pytest.raises(FlyqlError, match=message):
            postgresql.to_sql_where(parse(" or ".join([condition] * 20)).root, long)
        with pytest.raises(FlyqlError, match="more than 100 times"):
            postgresql.to_sql_where(
                parse(form.format("a|float|float|float")).root, columns()
            )
    assert len(postgresql.to_sql_where(where(150), columns())) < 1_000_000
    with pytest.raises(FlyqlError, match=message):
        postgresql.to_sql_where(where(250), columns())
    with pytest.raises(FlyqlError, match=message):
        postgresql.to_sql_where(where(10), columns("x" * 2000))
    with pytest.raises(FlyqlError, match=message):
        postgresql.to_sql_select(", ".join(["a|float|float|float"] * 250), columns())


def test_limit_of_transformer_sql_in_json_paths():
    def where(json_type, query):
        columns = {"j": clickhouse.Column("j", json_type)}
        return clickhouse.to_sql_where(parse(query).root, columns)

    casts = "|float" * 6
    # `!~` on a path of a JSON column writes the chain two times.
    assert where("JSON", f"j.x{casts} ~ 'v'")
    assert where("JSON", f"j.x{'|float' * 5} !~ 'v'")
    with pytest.raises(FlyqlError, match="more than 100 times"):
        where("JSON", f"j.x{casts} !~ 'v'")
    # A cast of a path of a JSON text column writes the path three times.
    assert where("jsonstring", f"j.{'x' * 5000}{casts} = 1")
    for path in ("x" * 15_000, "'" + "\\'" * 5000 + "'"):
        with pytest.raises(FlyqlError, match="transformers make too much SQL"):
            where("jsonstring", f"j.{path}{casts} = 1")


@pytest.mark.parametrize("limit", [{}, {"max_transformers": None}])
def test_default_limit_of_transformers_in_columns(limit):
    capabilities = {"transformers": True, **limit}
    assert parse_columns("a" + "|upper" * 100, capabilities)
    with pytest.raises(ParserError, match=r"exceeded \(100\)"):
        parse_columns("a" + "|upper" * 101, capabilities)


def test_limit_of_list_items_in_templates():
    modifiers = default_modifier_registry()
    calls = []
    modifiers.register(
        Modifier("count", True, lambda v: calls.append(1) or str(len(v)))
    )
    ids = [1] * 20_000

    def bind(query):
        root = parse(query).root
        bind_params(root, {"x": ids}, interpolate=True, modifiers=modifiers)

    bind("a = '" + "${x:count}" * 5 + "'")
    bind("a = '" + "${x:count}" * 4 + "' or b in $x")
    calls.clear()
    for query in (
        "a = '" + "${x:count}" * 6 + "'",
        "a in $x or b = '" + "${x:count}" * 5 + "'",
    ):
        with pytest.raises(FlyqlError, match=LIST_LIMIT):
            bind(query)
    assert len(calls) == 9
    columns = parse_columns("a|f('" + "${x:count}" * 6 + "')", {"transformers": True})
    with pytest.raises(FlyqlError, match=LIST_LIMIT):
        bind_columns(columns, {"x": ids}, interpolate=True, modifiers=modifiers)


NAME = {"type": "string", "values": ["only"]}
OTHER = {"type": "string"}


@pytest.mark.parametrize(
    "fields", [{"Name": NAME, "name": OTHER}, {"name": OTHER, "Name": NAME}]
)
def test_names_that_differ_in_case_are_different_columns(fields):
    source = {**fields, "user": {"type": "struct", "children": fields}}
    for schema in (
        ColumnSchema.from_plain_object(source),
        ColumnSchema.from_plain_object(
            {
                name: column.as_dict()
                for name, column in ColumnSchema.from_plain_object(
                    source
                ).columns.items()
            }
        ),
    ):
        for prefix in ("", "user."):
            for name, count in [("Name", 1), ("name", 0)]:
                for query, value in [
                    ("= $x", "z"),
                    ("= 'z'", None),
                    ("in $x", ["z"]),
                    ("in ['z']", None),
                ]:
                    root = parse(f"{prefix}{name} {query}").root
                    bind_params(root, {} if value is None else {"x": value})
                    assert len(diagnose(root, schema)) == count
            found = diagnose(parse(f"{prefix}NAME = 'z'").root, schema)
            assert [d.code for d in found] == ["unknown_column"]


def test_the_matcher_reads_the_exact_name():
    schema = ColumnSchema.from_plain_object(
        {
            "a": {"type": "string"},
            "user": {"type": "struct", "children": {"Name": {"type": "string"}}},
        }
    )
    record = Record({"a": "secret", "user": {"Name": "public", "name": "secret"}})
    evaluator = Evaluator(columns=schema)
    for query in ("a = $x", "a in [$x]"):
        root = bind_params(parse(query).root, {"x": ColumnRef("user.Name")})
        assert evaluator.evaluate(root, record) is False
        root = bind_params(parse(query).root, {"x": ColumnRef("user.name")})
        with pytest.raises(FlyqlError, match="unknown column: user.name"):
            evaluator.evaluate(root, record)
