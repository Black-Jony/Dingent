import json
from types import SimpleNamespace
from typing import Any, cast

import pytest
from langchain.agents.middleware.types import ToolCallRequest
from langchain_core.messages import HumanMessage, ToolMessage
from langgraph.types import Command
from pytest_mock import MockerFixture

from dingent.engine.agents.query_presentation import make_query_artifact, show_query_results
from dingent.engine.agents.simple_agent import DingMiddleware


@pytest.mark.asyncio
async def test_new_tool_uses_generic_protocol_without_database_specific_code(mocker: MockerFixture) -> None:
    payload = {
        "type": "query-result",
        "summary": {"total": 25, "organisms": ["rice", "maize"]},
        "data": [{"id": "record1"}],
        "display": [{"type": "table", "title": "New resource", "columns": ["id"], "rows": [["record1"]]}],
    }
    request = cast(ToolCallRequest, SimpleNamespace(tool_call={"id": "query", "args": {"species": "plants"}}, tool=SimpleNamespace(name="new_resource_search")))
    result = ToolMessage(json.dumps(payload), tool_call_id="query")
    output = await DingMiddleware().awrap_tool_call(request, mocker.AsyncMock(return_value=result))
    assert isinstance(output, Command)
    messages = output.update["messages"]
    assert len(messages) == 1  # No list UI for internal analysis or count-only questions.
    summary = json.loads(messages[0].content)
    assert summary["total"] == 25
    assert summary["organisms"] == ["rice", "maize"]
    assert "data" not in summary
    published = await show_query_results.ainvoke(
        {
            "type": "tool_call",
            "name": "show_query_results",
            "id": "show",
            "args": {"query_ids": [summary["query_id"]], "state": {"messages": [HumanMessage("show records"), *messages]}},
        }
    )
    assert published.update["messages"][1].content == payload["display"]


@pytest.mark.asyncio
async def test_one_publication_can_select_results_from_different_tools() -> None:
    messages: list[Any] = [HumanMessage("show both datasets")]
    for source in ("resource_a", "resource_b"):
        artifact, content = make_query_artifact(
            source=source, query={"species": "plants"}, data=[], summary={"total": 1}, displays=[{"type": "markdown", "content": source}], query_id=source
        )
        messages.append(ToolMessage(content, tool_call_id=source, artifact=artifact))
    output = await show_query_results.ainvoke(
        {"type": "tool_call", "name": "show_query_results", "id": "show", "args": {"query_ids": ["resource_a", "resource_b"], "state": {"messages": messages}}}
    )
    assert len(output.update["messages"][1].content) == 2


@pytest.mark.asyncio
async def test_publication_summarizes_only_selected_first_pages() -> None:
    nucleotide = {
        "page": 1,
        "total": 50,
        "data_type": "Nucleotide",
        "items": [
            {"length": "1022", "moltype": "DNA", "dataSource": "GenBank", "geolocation": "India"},
            {"length": 458, "moltype": "DNA", "dataSource": "GenBank", "geolocation": "Bangladesh"},
            {"length": "-", "moltype": "-", "geolocation": "—", "fileloc": "/hidden.gbf"},
        ],
    }
    protein = {"page": 1, "total": 12, "data_type": "Protein", "items": [{"length": 170, "dataSource": "RefSeq"}]}
    assemblies = {
        "page": 1,
        "totalHits": 14,
        "data": [
            {"attrs": {"assembly_level": "Complete genome", "genome_representation": "Full Genome"}},
            {"attrs": {"assembly_level": "Draft genome in chromosome level", "genome_representation": "Full Genome"}},
        ],
    }
    datasets = [
        ("nucleotide", "GenBase", "genbase-search", nucleotide),
        ("protein", "GenBase", "genbase-search", protein),
        ("assemblies", "GWH", "gwh-search", assemblies),
        ("later", "GenBase", "genbase-search", {**nucleotide, "page": 2}),
        ("diagnostic", "GenBase", "genbase-search", {**nucleotide, "total": 99}),
        ("empty", "GenBase", "genbase-search", {**nucleotide, "total": 0, "items": []}),
    ]
    messages: list[Any] = [HumanMessage("查询核酸、蛋白质和组装数据")]
    displays = []
    for query_id, source, kind, result in datasets:
        candidates = [] if query_id == "empty" else [{"type": kind, "result": result}]
        artifact, content = make_query_artifact(source=source, query={"term": query_id}, data=result, summary={}, displays=candidates, query_id=query_id)
        assert "first_page_summaries" not in json.loads(content)
        messages.append(ToolMessage(content, tool_call_id=query_id, artifact=artifact))
        if query_id != "diagnostic":
            displays.extend(candidates)

    output = await show_query_results.ainvoke(
        {
            "type": "tool_call",
            "name": "show_query_results",
            "id": "show",
            "args": {"query_ids": ["nucleotide", "protein", "assemblies", "later", "empty"], "state": {"messages": messages}},
        }
    )
    tool_message, activity = output.update["messages"]
    context = json.loads(tool_message.content)
    assert context["tables_published"] == 4
    assert activity.content == displays
    assert "/hidden.gbf" not in tool_message.content
    summaries = {summary["query_id"]: summary for summary in context["first_page_summaries"]}
    assert list(summaries) == ["nucleotide", "protein", "assemblies"]
    assert summaries["nucleotide"] == {
        "query_id": "nucleotide",
        "source": "GenBase",
        "data_type": "Nucleotide",
        "total_hits": 50,
        "record_count": 3,
        "molecule_types": {"DNA": 2},
        "data_sources": {"GenBank": 2},
        "geolocations": {"India": 1, "Bangladesh": 1},
        "sequence_length": {"min": 458, "max": 1022, "records_with_length": 2},
    }
    assert summaries["protein"]["data_type"] == "Protein"
    assert summaries["protein"]["data_sources"] == {"RefSeq": 1}
    assert summaries["assemblies"]["assembly_levels"] == {"Complete genome": 1, "Draft genome in chromosome level": 1}
    assert summaries["assemblies"]["genome_representations"] == {"Full Genome": 2}
