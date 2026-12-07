"""The generators must reject a Duration that is not an integer and a unit.

The text parser and the Duration constructor do not make such an object. This
is a guard for a host that changes the object after its construction, or that
gets the AST from an external source.
"""

import pytest

from flyql.core.exceptions import FlyqlError
from flyql.core.expression import Duration
from flyql.core.parser import parse
from flyql.generators.clickhouse.column import Column as ClickHouseColumn
from flyql.generators.clickhouse.generator import to_sql_where as clickhouse_where
from flyql.generators.postgresql.column import Column as PostgreSQLColumn
from flyql.generators.postgresql.generator import to_sql_where as postgresql_where
from flyql.generators.starrocks.column import Column as StarRocksColumn
from flyql.generators.starrocks.generator import to_sql_where as starrocks_where

DIALECTS = [
    pytest.param(
        clickhouse_where, {"ts": ClickHouseColumn("ts", "DateTime")}, id="clickhouse"
    ),
    pytest.param(
        postgresql_where, {"ts": PostgreSQLColumn("ts", "timestamp")}, id="postgresql"
    ),
    pytest.param(
        starrocks_where, {"ts": StarRocksColumn("ts", "datetime")}, id="starrocks"
    ),
]

MUTATIONS = [
    pytest.param("value", "0 SECOND) OR TRUE --", id="value_sql_text"),
    pytest.param("value", "0 seconds') OR TRUE --", id="value_sql_text_quote"),
    pytest.param("value", "5", id="value_digit_string"),
    pytest.param("value", 1.5, id="value_float"),
    pytest.param("value", True, id="value_bool"),
    pytest.param("value", 1_000_000_000, id="value_above_limit"),
    pytest.param("unit", "SECOND) OR TRUE --", id="unit_sql_text"),
    pytest.param("unit", "y", id="unit_unknown"),
]


@pytest.mark.parametrize("to_sql_where,columns", DIALECTS)
@pytest.mark.parametrize("field,bad_value", MUTATIONS)
def test_mutated_duration_is_rejected(to_sql_where, columns, field, bad_value):
    root = parse("ts > ago(1h)").root

    # The query is valid before the mutation.
    assert to_sql_where(root, columns)

    duration = root.left.expression.value.duration_args[0]
    setattr(duration, field, bad_value)

    with pytest.raises(FlyqlError, match="invalid duration"):
        to_sql_where(root, columns)


# A duration is at most 999,999,999 seconds, also in total for one ago()
# call. A longer one is outside the date range of a database. See the
# security audit recheck of 2026-12-07 (F10).
TOO_LONG = [
    pytest.param(999_999_999, "w", id="max_weeks"),
    pytest.param(999_999_999, "d", id="max_days"),
    pytest.param(999_999_999, "h", id="max_hours"),
    pytest.param(1654, "w", id="weeks_above_limit"),
    pytest.param(-1654, "w", id="negative_weeks_above_limit"),
]


@pytest.mark.parametrize("to_sql_where,columns", DIALECTS)
@pytest.mark.parametrize("value,unit", TOO_LONG)
def test_duration_above_the_seconds_limit_is_rejected(
    to_sql_where, columns, value, unit
):
    root = parse("ts > ago(1h)").root
    duration = root.left.expression.value.duration_args[0]
    duration.value = value
    duration.unit = unit

    with pytest.raises(FlyqlError, match="too large"):
        to_sql_where(root, columns)


@pytest.mark.parametrize("to_sql_where,columns", DIALECTS)
def test_total_of_durations_above_the_seconds_limit_is_rejected(to_sql_where, columns):
    root = parse("ts > ago(1653w3d)").root
    assert to_sql_where(root, columns)

    durations = root.left.expression.value.duration_args
    durations.append(Duration(1, "d"))

    with pytest.raises(FlyqlError, match="too large"):
        to_sql_where(root, columns)


@pytest.mark.parametrize("to_sql_where,columns", DIALECTS)
def test_total_of_durations_at_the_seconds_limit_is_accepted(to_sql_where, columns):
    root = parse("ts > ago(1653w3d1h46m39s)").root
    assert to_sql_where(root, columns)
