from __future__ import annotations

import json
from typing import Any

import pytest
from aiohttp import web
from fastmcp import Client
from fastmcp.exceptions import ToolError
from pydantic import ValidationError
from pytest_mock import MockerFixture

from examples.plugins.genbase_search import server
from examples.plugins.genbase_search.server import FIELD_REGISTRY, SearchCondition, build_term, create_server, format_result


@pytest.mark.asyncio
async def test_fetch_uses_system_certificate_context(mocker: MockerFixture) -> None:
    context = mocker.patch.object(server.truststore, "SSLContext")
    connector = mocker.patch.object(server.aiohttp, "TCPConnector")
    session_type = mocker.patch.object(server.aiohttp, "ClientSession")
    session = mocker.MagicMock()
    session_type.return_value.__aenter__.return_value = session
    response = session.get.return_value.__aenter__.return_value
    response.status = 200
    response.json = mocker.AsyncMock(return_value={"data": [], "totalHits": 0})
    await server.fetch_page({"term": "human"})
    connector.assert_called_once_with(ssl=context.return_value)
    assert session_type.call_args.kwargs["connector"] is connector.return_value


@pytest.mark.asyncio
async def test_fetch_timeout_has_specific_diagnostic(mocker: MockerFixture) -> None:
    session_type = mocker.patch.object(server.aiohttp, "ClientSession")
    session = mocker.MagicMock()
    session_type.return_value.__aenter__.return_value = session
    session.get.side_effect = TimeoutError
    with pytest.raises(ToolError, match="45"):
        await server.fetch_page({"term": "human"})


@pytest.mark.parametrize("operator", ["AND", "OR", "NOT"])
def test_unmatched_condition_preserves_requested_operator(operator: str) -> None:
    conditions = [
        SearchCondition(field="Author", value="zhangsan"),
        SearchCondition(field="Accession", value="awarwc"),
        SearchCondition.model_validate({"field": None, "value": "cancer", "operator": operator}),
    ]
    assert build_term(conditions) == f"((zhangsan[Author]) AND (awarwc[Accession])) {operator} (cancer)"


def test_unmatched_conditions_are_individually_combined_with_and() -> None:
    conditions = [
        SearchCondition(field="Author", value="zhangsan"),
        SearchCondition(field="Accession", value="awarwc"),
        SearchCondition(field=None, value="cancer"),
    ]
    assert build_term(conditions) == "((zhangsan[Author]) AND (awarwc[Accession])) AND (cancer)"
    conditions.append(SearchCondition(field=None, value="resistance"))
    assert build_term(conditions) == "(((zhangsan[Author]) AND (awarwc[Accession])) AND (cancer)) AND (resistance)"


def test_term_combines_fields_and_free_text() -> None:
    conditions = [
        SearchCondition(field="Data Source", value="GenBase"),
        SearchCondition(field="Accession", value=" AH007122.2 "),
        SearchCondition(field="Organism", value="Homo sapiens"),
        SearchCondition(value="resistance cancer", operator="NOT"),
    ]
    assert build_term(conditions) == "(((GenBase[Data Source]) AND (AH007122.2[Accession])) AND (Homo sapiens[Organism])) NOT (resistance cancer)"
    assert build_term([SearchCondition(value="BRCA1 cancer")]) == "BRCA1 cancer"
    assert build_term([SearchCondition(value="one"), SearchCondition(value="two", operator="OR")]) == "(one) OR (two)"


@pytest.mark.parametrize("value", ["", "   ", "gene[Title]", "one) OR (two", "one\ntwo"])
def test_invalid_values_are_rejected(value: str) -> None:
    with pytest.raises(ValidationError):
        SearchCondition(value=value)


def test_invalid_field_and_empty_expression_are_rejected() -> None:
    with pytest.raises(ValidationError):
        SearchCondition(field="Invented field", value="gene")
    with pytest.raises(ToolError):
        build_term([])
    with pytest.raises(ToolError):
        build_term([SearchCondition(value="gene", operator="NOT")])


@pytest.mark.asyncio
async def test_mcp_schema_exposes_registry_and_validates_arguments(mocker: MockerFixture) -> None:
    fetch = mocker.patch.object(server, "fetch_page", new_callable=mocker.AsyncMock)
    async with Client(create_server()) as client:
        tools = await client.list_tools()
        schema = json.dumps(tools[0].inputSchema, ensure_ascii=False)
        for name, description in FIELD_REGISTRY.items():
            assert name in schema
            assert description in schema
        for arguments in (
            {"conditions": [{"value": "gene"}], "data_type": "DNA"},
            {"conditions": [{"value": "gene"}], "data_type": "Protein", "page": 0},
            {"conditions": [{"value": "gene"}], "data_type": "Protein", "length": 101},
            {"conditions": [{"field": "Unknown", "value": "gene"}], "data_type": "Protein"},
        ):
            with pytest.raises(Exception, match="validation"):
                await client.call_tool("search_genbase", arguments)
    fetch.assert_not_called()


@pytest.mark.asyncio
async def test_mcp_search_sends_encoded_parameters_and_returns_page(mocker: MockerFixture) -> None:
    received: dict[str, str] = {}

    async def query(request: web.Request) -> web.Response:
        received.update(request.query)
        return web.json_response({"totalHits": 3, "data": [{"accession": "example.2", "definition": "title", "organism": "example", "length": "100"}]})

    app = web.Application()
    app.router.add_get("/query", query)
    runner = web.AppRunner(app)
    await runner.setup()
    try:
        site = web.TCPSite(runner, "127.0.0.1", 0)
        await site.start()
        port = runner.addresses[0][1]
        mocker.patch.object(server, "ENDPOINT", f"http://127.0.0.1:{port}/query")
        async with Client(create_server()) as client:
            result = await client.call_tool(
                "search_genbase",
                {"conditions": [{"field": "Organism", "value": "Homo sapiens"}, {"value": "a&b 中文"}], "data_type": "Protein", "page": 2, "length": 1},
            )
            data = result.data["data"]
            assert data["page"] == 2
            assert data["total"] == 3
            assert data["has_next"] is True
            assert data["items"][0]["accession"] == "example.2"
            assert "display" not in result.data
            assert result.data["query_id"] == json.loads(result.data["model_text"])["query_id"]
            assert "items" not in json.loads(result.data["model_text"])
    finally:
        await runner.cleanup()
    assert received["term"] == "(Homo sapiens[Organism]) AND (a&b 中文)"
    assert received["searchType"] == "2"
    assert received["dataTypeName"] == "Protein"
    assert received["page"] == "2"
    assert received["length"] == "1"
    assert received["sortField"] == "date"


@pytest.mark.parametrize("payload", [{}, {"data": [], "totalHits": "3"}, {"data": ["bad"], "totalHits": 1}])
def test_malformed_upstream_data_is_rejected(payload: dict[str, Any]) -> None:
    with pytest.raises(ToolError):
        format_result(payload, "gene", "Nucleotide", 1, 10)


def test_empty_page_and_last_page() -> None:
    data = format_result({"data": [], "totalHits": 0}, "gene", "Nucleotide", 1, 10)["data"]
    assert data["items"] == []
    assert data["has_next"] is False
