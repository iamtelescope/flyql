"""StarRocks E2E tests for Python FlyQL generator.

Connects to a real StarRocks instance via HTTP SQL API, generates SQL from FlyQL queries
using the Python generator, executes the SQL, and validates returned IDs
match expected results from the shared test cases.

Outputs a JSON report compatible with the e2e runner when E2E_REPORT_JSON is set.
"""

import json
import os
import sys
from pathlib import Path
from typing import Any, Optional

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from flyql.core.parser import parse  # noqa: E402
from case_params import bind_case  # noqa: E402
from flyql.generators.starrocks.column import Column  # noqa: E402
from flyql.generators.starrocks.generator import (
    to_sql_where,
    to_sql_select,
)  # noqa: E402

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
TEST_DATA_DIR = REPO_ROOT / "tests-data" / "e2e"

SR_HOST = os.environ.get("STARROCKS_HOST", "localhost")
SR_HTTP_PORT = os.environ.get("STARROCKS_HTTP_PORT", "18030")
SR_USER = os.environ.get("STARROCKS_USER", "root")
SR_PASS = os.environ.get("STARROCKS_PASSWORD", "")

_results: list[dict[str, Any]] = []


def sr_query(sql: str) -> list[dict[str, Any]]:
    """Execute a query against StarRocks via HTTP SQL API."""
    import urllib.request
    import urllib.error
    import base64

    url = f"http://{SR_HOST}:{SR_HTTP_PORT}/api/v1/catalogs/default_catalog/databases/flyql_test/sql"
    body = json.dumps({"query": f"{sql};"}).encode("utf-8")

    credentials = base64.b64encode(f"{SR_USER}:{SR_PASS}".encode()).decode()
    req = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Basic {credentials}",
        },
    )

    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            text = resp.read().decode("utf-8")
    except urllib.error.HTTPError as e:
        error_body = e.read().decode("utf-8") if e.fp else ""
        raise RuntimeError(f"StarRocks HTTP error {e.code}: {error_body}") from e
    except Exception as e:
        raise RuntimeError(f"StarRocks error: {e}") from e

    # StarRocks HTTP SQL API returns newline-delimited JSON:
    # {"connectionId":...}
    # {"meta":[...]}
    # {"data":[...]}  (one per row)
    # {"statistics":...}
    lines = [json.loads(line) for line in text.strip().split("\n") if line.strip()]

    meta: list[dict[str, str]] = []
    col_names: list[str] = []
    result_rows: list[dict[str, Any]] = []

    for obj in lines:
        if "meta" in obj:
            meta = obj["meta"]
            col_names = [m.get("name", f"col{i}") for i, m in enumerate(meta)]
        elif "data" in obj:
            row_values = obj["data"]
            if col_names:
                result_rows.append(dict(zip(col_names, row_values)))
            else:
                result_rows.append({"col0": row_values[0]} if row_values else {})

    return result_rows


def sr_init_db() -> None:
    """Run init.sql against StarRocks to create table and load data."""
    init_sql = TEST_DATA_DIR / "starrocks" / "init.sql"
    if not init_sql.exists():
        return

    content = init_sql.read_text()
    statements = [s.strip() for s in content.split(";") if s.strip()]

    import urllib.request
    import urllib.error
    import base64

    credentials = base64.b64encode(f"{SR_USER}:{SR_PASS}".encode()).decode()

    for stmt in statements:
        if not stmt:
            continue
        # Use the generic endpoint for DDL/DML
        db = (
            "flyql_test"
            if "USE flyql_test" not in stmt and "CREATE DATABASE" not in stmt
            else ""
        )
        catalog_path = (
            f"default_catalog/databases/{db}" if db else "default_catalog/databases/"
        )
        url = f"http://{SR_HOST}:{SR_HTTP_PORT}/api/v1/catalogs/{catalog_path}/sql"
        body = json.dumps({"query": f"{stmt};"}).encode("utf-8")

        req = urllib.request.Request(
            url,
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Basic {credentials}",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                resp.read()
        except Exception:
            pass  # Ignore errors (table may already exist)


def load_json(path: Path) -> Any:
    return json.loads(path.read_text())


def build_columns() -> dict[str, Column]:
    col_data = load_json(TEST_DATA_DIR / "starrocks" / "columns.json")
    columns: dict[str, Column] = {}
    for key, col in col_data["columns"].items():
        columns[key] = Column(
            name=col["name"],
            _type=col["type"],
            values=col.get("values"),
        )
    return columns


def build_join_columns() -> dict[str, Column]:
    col_data = load_json(TEST_DATA_DIR / "starrocks" / "join_columns.json")
    columns: dict[str, Column] = {}
    for key, col in col_data["columns"].items():
        c = Column(
            name=col["name"],
            _type=col["type"],
            values=col.get("values"),
        )
        if col.get("raw_identifier"):
            c.with_raw_identifier(col["raw_identifier"])
        columns[key] = c
    return columns


def load_test_cases() -> list[dict[str, Any]]:
    data = load_json(TEST_DATA_DIR / "test_cases.json")
    return [tc for tc in data["tests"] if "starrocks" in tc["databases"]]


def column_from_definition(definition: dict[str, Any]) -> Column:
    """Build a column from a plain definition, with its children."""
    return Column(
        name=definition["name"],
        _type=definition.get("type"),
        values=definition.get("values"),
        raw_identifier=definition.get("raw_identifier", ""),
        children=[column_from_definition(c) for c in definition.get("children", [])],
    )


def build_where_columns() -> dict[str, Column]:
    """The columns of the main WHERE test: columns.json plus the nested
    columns. The tests that iterate all columns use build_columns, because a
    group column has no SQL of its own."""
    columns = build_columns()
    nested = load_json(TEST_DATA_DIR / "starrocks" / "nested_columns.json")
    for key, definition in nested["columns"].items():
        columns[key] = column_from_definition(definition)
    return columns


def load_nested_test_cases() -> list[dict[str, Any]]:
    """The WHERE cases for nested columns. They need build_where_columns."""
    data = load_json(TEST_DATA_DIR / "nested_test_cases.json")
    if not data["tests"]:
        raise RuntimeError("nested_test_cases.json has no tests")
    return [tc for tc in data["tests"] if "starrocks" in tc["databases"]]


def load_where_test_cases() -> list[dict[str, Any]]:
    return load_test_cases() + load_nested_test_cases()


def load_error_test_cases() -> list[dict[str, Any]]:
    data = load_json(TEST_DATA_DIR / "error_test_cases.json")
    return [tc for tc in data["tests"] if "starrocks" in tc["databases"]]


def load_join_test_cases() -> list[dict[str, Any]]:
    data = load_json(TEST_DATA_DIR / "join_test_cases.json")
    return [tc for tc in data["tests"] if "starrocks" in tc["databases"]]


def load_select_test_cases() -> list[dict[str, Any]]:
    data = load_json(TEST_DATA_DIR / "starrocks" / "select_test_cases.json")
    return data["tests"]


def load_join_select_test_cases() -> list[dict[str, Any]]:
    data = load_json(TEST_DATA_DIR / "starrocks" / "join_select_test_cases.json")
    return data["tests"]


@pytest.fixture(scope="module")
def sr_available() -> bool:
    try:
        sr_init_db()
        rows = sr_query("SELECT 1 AS ok")
        return len(rows) > 0 and int(rows[0].get("ok", 0)) == 1
    except Exception:
        return False


@pytest.fixture(scope="module")
def columns() -> dict[str, Column]:
    return build_columns()


@pytest.fixture(scope="module")
def where_columns() -> dict[str, Column]:
    return build_where_columns()


def ids_match(expected: list[int], got: list[int]) -> bool:
    return sorted(expected) == sorted(got)


@pytest.mark.parametrize(
    "name,flyql,params,expected_ids",
    [
        (tc["name"], tc["flyql"], tc.get("params"), tc["expected_ids"])
        for tc in load_where_test_cases()
    ],
    ids=[tc["name"] for tc in load_where_test_cases()],
)
def test_starrocks_where(
    sr_available: bool,
    where_columns: dict[str, Column],
    name: str,
    flyql: str,
    params: Optional[dict[str, Any]],
    expected_ids: list[int],
) -> None:
    result: dict[str, Any] = {
        "kind": "where",
        "database": "starrocks",
        "name": name,
        "flyql": flyql,
        "sql": "",
        "expected_ids": expected_ids,
        "returned_ids": [],
        "passed": False,
        "error": "",
    }

    if not sr_available:
        result["error"] = "StarRocks not available"
        _results.append(result)
        pytest.skip("StarRocks not available")
        return

    try:
        parsed = parse(flyql)
        bind_case(parsed.root, params)
        sql_where = to_sql_where(parsed.root, where_columns)
        result["sql"] = sql_where

        query = f"SELECT id FROM flyql_e2e_test WHERE {sql_where} ORDER BY id"
        rows = sr_query(query)
        returned_ids = [int(r["id"]) for r in rows]
        result["returned_ids"] = returned_ids
        result["passed"] = ids_match(expected_ids, returned_ids)

        _results.append(result)
        assert result["passed"], f"expected {expected_ids}, got {returned_ids}"
    except Exception as e:
        result["error"] = str(e)
        _results.append(result)
        raise


@pytest.mark.parametrize(
    "name,flyql,expected_error",
    [
        (tc["name"], tc["flyql"], tc["expected_error_contains"])
        for tc in load_error_test_cases()
    ],
    ids=[tc["name"] for tc in load_error_test_cases()],
)
def test_starrocks_where_error(
    sr_available: bool,
    columns: dict[str, Column],
    name: str,
    flyql: str,
    expected_error: str,
) -> None:
    """The database must reject the generated SQL. A query that succeeds is a
    failure: it means that the input was read as SQL."""
    result: dict[str, Any] = {
        "kind": "where_error",
        "database": "starrocks",
        "name": name,
        "flyql": flyql,
        "sql": "",
        "expected_error": expected_error,
        "database_error": "",
        "returned_ids": [],
        "passed": False,
        "error": "",
    }

    if not sr_available:
        result["error"] = "StarRocks not available"
        _results.append(result)
        pytest.skip("StarRocks not available")
        return

    try:
        parsed = parse(flyql)
        sql_where = to_sql_where(parsed.root, columns)
        result["sql"] = sql_where
    except Exception as e:
        result["error"] = f"generate SQL: {e}"
        _results.append(result)
        raise

    query = f"SELECT id FROM flyql_e2e_test WHERE {sql_where} ORDER BY id"
    try:
        rows = sr_query(query)
    except RuntimeError as e:
        result["database_error"] = str(e)
    else:
        result["returned_ids"] = [int(r["id"]) for r in rows]
        result["error"] = (
            f"query succeeded and returned ids {result['returned_ids']}, "
            f"expected a database error with {expected_error!r}"
        )
        _results.append(result)
        pytest.fail(result["error"])

    result["passed"] = expected_error.lower() in result["database_error"].lower()
    if not result["passed"]:
        result["error"] = (
            f"database error does not contain {expected_error!r}: "
            f"{result['database_error']}"
        )
    _results.append(result)
    assert result["passed"], result["error"]


@pytest.mark.parametrize(
    "name,select_columns,expected_rows",
    [
        (tc["name"], tc["select_columns"], tc["expected_rows"])
        for tc in load_select_test_cases()
    ],
    ids=[tc["name"] for tc in load_select_test_cases()],
)
def test_starrocks_select(
    sr_available: bool,
    columns: dict[str, Column],
    name: str,
    select_columns: str,
    expected_rows: list[list[str]],
) -> None:
    result: dict[str, Any] = {
        "kind": "select",
        "database": "starrocks",
        "name": name,
        "select_columns": select_columns,
        "sql": "",
        "expected_rows": expected_rows,
        "returned_rows": [],
        "passed": False,
        "error": "",
    }

    if not sr_available:
        result["error"] = "StarRocks not available"
        _results.append(result)
        pytest.skip("StarRocks not available")
        return

    try:
        select_result = to_sql_select(select_columns, columns)
        result["sql"] = select_result.sql

        query = f"SELECT {select_result.sql} FROM flyql_e2e_test ORDER BY id"
        rows = sr_query(query)
        raw_rows = [
            [str(v) if v is not None else "null" for v in row.values()] for row in rows
        ]
        # Strip JSON quotes from StarRocks JSON path values and normalize nulls
        returned_rows = [
            [
                (
                    cell[1:-1]
                    if len(cell) >= 2 and cell.startswith('"') and cell.endswith('"')
                    else ("null" if cell == "None" else cell)
                )
                for cell in row
            ]
            for row in raw_rows
        ]
        result["returned_rows"] = returned_rows
        result["passed"] = returned_rows == expected_rows

        _results.append(result)
        assert result["passed"], f"expected {expected_rows}, got {returned_rows}"
    except Exception as e:
        result["error"] = str(e)
        _results.append(result)
        raise


@pytest.fixture(scope="module")
def join_columns() -> dict[str, Column]:
    return build_join_columns()


@pytest.mark.parametrize(
    "name,flyql,expected_ids",
    [(tc["name"], tc["flyql"], tc["expected_ids"]) for tc in load_join_test_cases()],
    ids=[tc["name"] for tc in load_join_test_cases()],
)
def test_starrocks_join(
    sr_available: bool,
    join_columns: dict[str, Column],
    name: str,
    flyql: str,
    expected_ids: list[int],
) -> None:
    result: dict[str, Any] = {
        "kind": "where",
        "database": "starrocks",
        "name": name,
        "flyql": flyql,
        "sql": "",
        "expected_ids": expected_ids,
        "returned_ids": [],
        "passed": False,
        "error": "",
    }

    if not sr_available:
        result["error"] = "StarRocks not available"
        _results.append(result)
        pytest.skip("StarRocks not available")
        return

    try:
        parsed = parse(flyql)
        sql_where = to_sql_where(parsed.root, join_columns)
        result["sql"] = sql_where

        query = f"SELECT t.id FROM flyql_e2e_test t INNER JOIN flyql_e2e_related r ON t.id = r.test_id WHERE {sql_where} ORDER BY t.id"
        rows = sr_query(query)
        returned_ids = [int(r["id"]) for r in rows]
        result["returned_ids"] = returned_ids
        result["passed"] = ids_match(expected_ids, returned_ids)

        _results.append(result)
        assert result["passed"], f"expected {expected_ids}, got {returned_ids}"
    except Exception as e:
        result["error"] = str(e)
        _results.append(result)
        raise


@pytest.fixture(scope="module")
def join_select_columns() -> dict[str, Column]:
    return build_join_columns()


@pytest.mark.parametrize(
    "name,select_columns,expected_rows",
    [
        (tc["name"], tc["select_columns"], tc["expected_rows"])
        for tc in load_join_select_test_cases()
    ],
    ids=[tc["name"] for tc in load_join_select_test_cases()],
)
def test_starrocks_join_select(
    sr_available: bool,
    join_select_columns: dict[str, Column],
    name: str,
    select_columns: str,
    expected_rows: list[list[str]],
) -> None:
    result: dict[str, Any] = {
        "kind": "select",
        "database": "starrocks",
        "name": name,
        "select_columns": select_columns,
        "sql": "",
        "expected_rows": expected_rows,
        "returned_rows": [],
        "passed": False,
        "error": "",
    }

    if not sr_available:
        result["error"] = "StarRocks not available"
        _results.append(result)
        pytest.skip("StarRocks not available")
        return

    try:
        select_result = to_sql_select(select_columns, join_select_columns)
        result["sql"] = select_result.sql

        query = f"SELECT {select_result.sql} FROM flyql_e2e_test t INNER JOIN flyql_e2e_related r ON t.id = r.test_id ORDER BY t.id"
        rows = sr_query(query)
        raw_rows = [
            [str(v) if v is not None else "null" for v in row.values()] for row in rows
        ]
        # Strip JSON quotes from StarRocks JSON path values and normalize nulls
        returned_rows = [
            [
                (
                    cell[1:-1]
                    if len(cell) >= 2 and cell.startswith('"') and cell.endswith('"')
                    else ("null" if cell == "None" else cell)
                )
                for cell in row
            ]
            for row in raw_rows
        ]
        result["returned_rows"] = returned_rows
        result["passed"] = returned_rows == expected_rows

        _results.append(result)
        assert result["passed"], f"expected {expected_rows}, got {returned_rows}"
    except Exception as e:
        result["error"] = str(e)
        _results.append(result)
        raise
