from __future__ import annotations

import json

import pytest
from fastmcp import Client
from fastmcp.exceptions import ToolError
from pytest_mock import MockerFixture

from examples.plugins.genbase_search import server


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "filters",
    [
        {"dataSource": "genbase"},
        {
            "speciesName": "Animals",
            "moleculeTypeName": "ms-DNA",
            "seqLength1": 10,
            "seqLength2": 1000,
            "updateDate1": "2024-01-01",
            "updateDate2": "2025-12-31",
            "dataSource": "refseq",
        },
        {"seqLength1": 0},
        {"seqLength2": 1000},
        {"updateDate1": "2024-02-29"},
        {"updateDate2": "2025-01-01"},
    ],
)
async def test_filters_only_and_combined_term_preserve_request_and_result(mocker: MockerFixture, filters: dict) -> None:
    fetch = mocker.patch.object(server, "fetch_page", new_callable=mocker.AsyncMock, return_value={"data": [], "totalHits": 0})
    async with Client(server.create_server()) as client:
        for conditions in (None, [{"field": "Organism", "value": "Homo sapiens"}]):
            arguments = {"data_type": "Nucleotide", **filters}
            if conditions:
                arguments["conditions"] = conditions
            result = await client.call_tool("search_genbase", arguments)
            params = fetch.call_args.args[0]
            assert params["term"] == ("Homo sapiens[Organism]" if conditions else "")
            assert all(params[key] == value for key, value in filters.items())
            assert result.data["data"]["filters"] == filters
            assert json.loads(result.data["model_text"])["filters"] == filters


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "filters",
    [
        {},
        {"speciesName": "human"},
        {"dataSource": "invented"},
        {"moleculeTypeName": "ds-DNA"},
        {"seqLength1": -1},
        {"seqLength2": 1.5},
        {"seqLength1": True},
        {"seqLength1": 1000, "seqLength2": 10},
        {"updateDate1": "2025-02-29"},
        {"updateDate2": "2025/01/01"},
        {"updateDate1": "2025-01-01", "updateDate2": "2024-12-31"},
    ],
)
async def test_invalid_or_empty_filters_never_send_request(mocker: MockerFixture, filters: dict) -> None:
    fetch = mocker.patch.object(server, "fetch_page", new_callable=mocker.AsyncMock)
    async with Client(server.create_server()) as client:
        with pytest.raises(ToolError):
            await client.call_tool("search_genbase", {"data_type": "Nucleotide", **filters})
    fetch.assert_not_called()


@pytest.mark.parametrize("value", server.DataSource.__args__)
def test_recognized_source_is_promoted_without_duplicate_term(value: str) -> None:
    term, filters = server.prepare_query([server.SearchCondition(field="Data Source", value=value.upper())], server.QueryFilters(dataSource=value))
    assert term == ""
    assert filters == {"dataSource": value}


def test_unknown_source_falls_back_and_boolean_expression_is_preserved() -> None:
    conditions = [server.SearchCondition(field="Data Source", value="OtherDB")]
    assert server.prepare_query(conditions, server.QueryFilters()) == ("OtherDB[Data Source]", {})
    conditions = [server.SearchCondition(field="Data Source", value="genbase"), server.SearchCondition(field="Data Source", value="refseq", operator="OR")]
    assert server.prepare_query(conditions, server.QueryFilters()) == ("(genbase[Data Source]) OR (refseq[Data Source])", {})
    with pytest.raises(ToolError, match="冲突"):
        server.prepare_query(conditions[:1], server.QueryFilters(dataSource="refseq"))


@pytest.mark.parametrize("species", server.Species.__args__)
def test_species_category_promoted_but_organism_name_stays_in_term(species: str) -> None:
    conditions = [server.SearchCondition(field="Organism Classify", value=species), server.SearchCondition(field="Organism", value="Homo sapiens")]
    assert server.prepare_query(conditions, server.QueryFilters()) == ("Homo sapiens[Organism]", {"speciesName": species})


@pytest.mark.asyncio
async def test_schema_advertises_optional_conditions_and_all_filters() -> None:
    async with Client(server.create_server()) as client:
        tool = (await client.list_tools())[0]
        assert tool.inputSchema["required"] == ["data_type"]
        assert server.QueryFilters.model_fields.keys() <= tool.inputSchema["properties"].keys()
        assert "不得在 conditions/term 重复" in tool.description
