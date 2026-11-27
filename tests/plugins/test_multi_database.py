from __future__ import annotations

import json
from pathlib import Path

import pytest
from pytest_mock import MockerFixture

pytest.importorskip("langchain_community")
pytest.importorskip("sqlglot")

from fastmcp import Client  # noqa: E402
from fastmcp.exceptions import ToolError  # noqa: E402
from langchain_community.utilities import SQLDatabase  # noqa: E402
from sqlalchemy import URL, create_engine, text  # noqa: E402
from sqlalchemy.exc import OperationalError  # noqa: E402

from examples.plugins.multi_database.server import DatabaseConfig, DatabaseService, Settings, create_server, validate_query  # noqa: E402


@pytest.fixture
def config() -> DatabaseConfig:
    return DatabaseConfig("books", "Books", "books-host", 3307, "books-reader", "test-only-password", "books_db")


def test_settings_keep_addresses_and_credentials_independent(tmp_path: Path) -> None:
    env_file = tmp_path / ".env"
    env_file.write_text(
        "DATABASES=books,orders\nBOOKS_DB_HOST=books-host\nBOOKS_DB_PORT=3307\nBOOKS_DB_USER=books-reader\n"
        'BOOKS_DB_PASSWORD="p@ss:${NOT_EXPANDED}"\nBOOKS_DB_NAME=books_db\n'
        "ORDERS_DB_HOST=orders-host\nORDERS_DB_PORT=3308\nORDERS_DB_USER=orders-reader\nORDERS_DB_PASSWORD=orders-password\nORDERS_DB_NAME=orders_db\n",
        encoding="utf-8",
    )
    settings = Settings.from_env(env_file, {"ORDERS_DB_HOST": "override-orders-host"})
    books, orders = settings.databases
    assert books.url().host == "books-host"
    assert books.url().port == 3307
    assert books.url().username == "books-reader"
    assert books.url().password == "p@ss:${NOT_EXPANDED}"
    assert orders.url().host == "override-orders-host"
    assert orders.url().port == 3308
    assert orders.url().username == "orders-reader"
    assert orders.url().password == "orders-password"
    assert "p@ss" not in repr(books)


@pytest.mark.parametrize("value", ["books,books", "books,", "../books", "Books", "books;orders"])
def test_settings_reject_invalid_aliases(tmp_path: Path, value: str) -> None:
    with pytest.raises(ValueError, match="DATABASES"):
        Settings.from_env(tmp_path / ".env", {"DATABASES": value})


def test_missing_orders_credentials_do_not_fall_back_to_books(tmp_path: Path) -> None:
    settings = Settings.from_env(tmp_path / ".env", {"BOOKS_DB_HOST": "book-host", "BOOKS_DB_USER": "reader", "BOOKS_DB_PASSWORD": "fixture", "BOOKS_DB_NAME": "book"})
    assert settings.databases[0].url().host == "book-host"
    with pytest.raises(ToolError, match="ORDERS_DB_HOST"):
        settings.databases[1].url()


@pytest.mark.parametrize(
    "sql", ["SELECT * FROM book", "SELECT COUNT(*) FROM book", "WITH b AS (SELECT * FROM book) SELECT * FROM b", "SELECT id FROM book UNION SELECT id FROM book"]
)
def test_select_queries_are_bounded(config: DatabaseConfig, sql: str) -> None:
    assert "LIMIT 11" in validate_query(sql, config, {"book"}, 10)


@pytest.mark.parametrize(
    "sql",
    [
        "DELETE FROM book",
        "UPDATE book SET id=1",
        "DROP TABLE book",
        "SELECT * FROM book; DELETE FROM book",
        "SELECT * FROM orders_db.book",
        "SELECT * FROM mysql.user",
        "SELECT * FROM secret",
        "SELECT * FROM book FOR UPDATE",
        "SELECT * FROM book INTO OUTFILE '/tmp/data'",
        "SELECT SLEEP(10)",
        "SELECT BENCHMARK(100, 1)",
        "SELECT LOAD_FILE('/etc/passwd')",
        "SELECT GET_LOCK('x', 10)",
        "SHOW TABLES",
        "",
        "SELECT * FROM book LIMIT :limit",
        "WITH b AS (SELECT * FROM orders_db.book) SELECT * FROM b",
        "WITH secret AS (SELECT * FROM book) SELECT * FROM book JOIN orders_db.secret ON 1=1",
    ],
)
def test_disallowed_sql_is_rejected(config: DatabaseConfig, sql: str) -> None:
    with pytest.raises(ToolError):
        validate_query(sql, config, {"book"}, 10)


def test_existing_smaller_limit_is_preserved(config: DatabaseConfig) -> None:
    assert validate_query("SELECT * FROM book LIMIT 2", config, {"book"}, 10).endswith("LIMIT 2")


@pytest.fixture
def service(tmp_path: Path, config: DatabaseConfig):
    engine = create_engine(URL.create("sqlite", database=str(tmp_path / "books.sqlite")))
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE book (id INTEGER, title TEXT)"))
        connection.execute(text("INSERT INTO book VALUES (1, 'First'), (2, 'Second'), (3, 'Third')"))
        connection.execute(text("CREATE TABLE secret (value TEXT)"))
    db = SQLDatabase(engine, include_tables=["book"], sample_rows_in_table_info=0, lazy_table_reflection=True)
    result = DatabaseService(config, Settings((config,), max_rows=2))
    result._db, result._engine = db, engine
    yield result
    result.close()


def test_query_returns_bounded_rows_with_explicit_display(service: DatabaseService) -> None:
    response = service.query("SELECT * FROM book ORDER BY id")
    data = json.loads(response["model_text"])
    assert data == {"source": "books", "columns": ["id", "title"], "rows": [[1, "First"], [2, "Second"]], "truncated": True}
    assert response["display"][0]["type"] == "markdown"
    assert "| 1 | First |" in response["display"][0]["content"]
    assert "已截断" in response["display"][0]["content"]
    assert "display" not in service.query("SELECT COUNT(*) AS total FROM book", show_table=False)
    assert json.loads(service.query("SELECT COUNT(*) AS total FROM book")["model_text"])["rows"] == [[3]]


def test_schema_and_tables_do_not_display_sample_records(service: DatabaseService) -> None:
    assert json.loads(service.list_tables()["model_text"])["tables"] == ["book"]
    response = service.get_schema(["book"])
    assert "display" not in response
    assert "CREATE TABLE book" in response["model_text"]
    assert "First" not in response["model_text"]
    with pytest.raises(ToolError):
        service.get_schema(["secret"])
    with pytest.raises(ToolError):
        service.query("SELECT * FROM secret")


def test_query_masks_binary_and_marks_oversized_cells(service: DatabaseService) -> None:
    response = service.query("SELECT X'0102' AS binary_value, '" + "x" * 2001 + "' AS long_value", show_table=False)
    row = json.loads(response["model_text"])["rows"][0]
    assert row[0] == "<binary>"
    assert row[1] == "x" * 2000 + "…[截断]"


def test_connection_errors_do_not_expose_driver_details(mocker: MockerFixture, config: DatabaseConfig) -> None:
    service = DatabaseService(config, Settings((config,)))
    sensitive = "mysql://reader:password@private-host/db SELECT 'private value'"
    mocker.patch.object(service, "_database", side_effect=OperationalError("SELECT secret", {}, RuntimeError(sensitive)))
    with pytest.raises(ToolError) as caught:
        service.list_tables()
    assert sensitive not in str(caught.value)
    assert "private" not in str(caught.value)
    assert "books" in str(caught.value)


@pytest.mark.parametrize("name,value", [("MAX_RESULT_ROWS", "0"), ("MAX_RESULT_ROWS", "1001"), ("QUERY_TIMEOUT_SECONDS", "-1"), ("ORDERS_DB_PORT", "not-a-port")])
def test_invalid_numeric_settings_fail_clearly(tmp_path: Path, name: str, value: str) -> None:
    with pytest.raises(ValueError, match=name):
        Settings.from_env(tmp_path / ".env", {name: value})


@pytest.mark.asyncio
async def test_mcp_lists_six_tools_without_connecting_and_routes_to_bound_services(mocker: MockerFixture, config: DatabaseConfig) -> None:
    orders = DatabaseConfig("orders", "Orders", "other-host", 3308, "orders-reader", "other-fixture", "orders_db")
    query = mocker.patch.object(DatabaseService, "query", autospec=True, side_effect=lambda service, sql, show_table: {"model_text": service.config.alias})
    connect = mocker.patch("examples.plugins.multi_database.server.create_engine")
    async with Client(create_server(Settings((config, orders)))) as client:
        tools = await client.list_tools()
        assert {tool.name for tool in tools} == {f"{alias}_{operation}" for alias in ("books", "orders") for operation in ("list_tables", "get_schema", "query")}
        assert "Books" in next(tool.description or "" for tool in tools if tool.name == "books_query")
        assert "Orders" in next(tool.description or "" for tool in tools if tool.name == "orders_query")
        assert (await client.call_tool("books_query", {"sql": "SELECT 1"})).data == {"model_text": "books"}
        assert (await client.call_tool("orders_query", {"sql": "SELECT 2"})).data == {"model_text": "orders"}
    assert query.call_args_list[0].args[0].config.host == "books-host"
    assert query.call_args_list[1].args[0].config.host == "other-host"
    connect.assert_not_called()
