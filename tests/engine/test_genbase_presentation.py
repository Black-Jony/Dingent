from __future__ import annotations

import json
from types import SimpleNamespace
from typing import Any, cast

import pytest
from langchain.agents.middleware.types import ToolCallRequest
from langchain_core.language_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langchain_core.tools import tool
from langgraph.types import Command

from dingent.engine.agents.query_presentation import make_query_artifact as make_generic_artifact
from dingent.engine.agents.query_presentation import show_query_results
from dingent.engine.agents.simple_agent import DingMiddleware, build_simple_react_agent


def make_query_artifact(data: dict[str, Any], sort_rule: str = "desc", query_id: str | None = None) -> tuple[dict[str, Any], str]:
    return make_generic_artifact(
        source="GenBase",
        query={"term": data["term"], "data_type": data["data_type"]},
        data=data,
        summary={key: value for key, value in data.items() if key != "items"},
        query_id=query_id,
        displays=[{"type": "genbase-search", "result": data, "sort_rule": sort_rule}] if data["total"] and data["items"] else [],
    )


def query_message(query_id: str = "q1", term: str = "human", total: int = 473) -> ToolMessage:
    data = {
        "source": "GenBase",
        "term": term,
        "data_type": "Nucleotide",
        "page": 1,
        "page_size": 10,
        "total": total,
        "has_next": total > 10,
        "items": [{"accession": "A.1"}] if total else [],
    }
    artifact, content = make_query_artifact(data, query_id=query_id)
    return ToolMessage(content, tool_call_id=query_id, artifact=artifact)


async def publish(messages: list[Any], ids: list[str]) -> list[Any]:
    result = await show_query_results.ainvoke({"type": "tool_call", "id": "publish", "name": "show_query_results", "args": {"query_ids": ids, "state": {"messages": messages}}})
    assert isinstance(result, Command)
    return result.update["messages"]


@pytest.mark.asyncio
async def test_count_query_never_emits_a_display_even_with_legacy_plugin_artifact() -> None:
    query = query_message()
    payload = {"data": query.artifact["result"], "query_id": "q1", "display": [{"type": "table", "rows": []}]}
    request = cast(ToolCallRequest, SimpleNamespace(tool=SimpleNamespace(name="plugin_search_genbase"), tool_call={"id": "search", "args": {}}, state={"messages": []}))

    async def handler(_request: ToolCallRequest) -> ToolMessage:
        return ToolMessage("legacy content", tool_call_id="search", artifact={"structured_content": payload})

    result = await DingMiddleware().awrap_tool_call(request, handler)
    assert isinstance(result, Command)
    outputs = result.update["messages"]
    assert len(outputs) == 1
    assert isinstance(outputs[0], ToolMessage)
    summary = json.loads(outputs[0].content)
    assert summary["total"] == 473
    assert summary["query_id"] == "q1"
    assert "items" not in summary
    assert outputs[0].artifact["result"] == payload["data"]


@pytest.mark.asyncio
async def test_different_standalone_filters_have_distinct_publication_queries() -> None:
    messages = [HumanMessage("show both sources")]
    for source in ("genbase", "refseq"):
        payload = {
            "data": {"source": "GenBase", "term": "", "data_type": "Nucleotide", "filters": {"dataSource": source}, "items": [{"accession": source}], "total": 1},
            "query_id": source,
        }
        request = cast(ToolCallRequest, SimpleNamespace(tool=SimpleNamespace(name="search_genbase"), tool_call={"id": source, "args": {}}, state={"messages": []}))

        async def handler(_request: ToolCallRequest, response: dict[str, Any] = payload, call_id: str = source) -> ToolMessage:
            return ToolMessage("", tool_call_id=call_id, artifact={"structured_content": response})

        result = await DingMiddleware().awrap_tool_call(request, handler)
        assert isinstance(result, Command)
        message = result.update["messages"][0]
        assert message.artifact["query"]["filters"] == {"dataSource": source}
        messages.append(message)
    outputs = await publish(messages, ["genbase", "refseq"])
    assert json.loads(outputs[0].content)["tables_published"] == 2


@pytest.mark.asyncio
async def test_only_explicitly_selected_query_is_published() -> None:
    first = query_message("strict", "human AND ms-DNA", 0)
    diagnostic = query_message("diagnostic", "ms-DNA", 10)
    outputs = await publish([HumanMessage("show matching records"), first, diagnostic], ["strict"])
    assert len(outputs) == 1  # Empty results do not become tables, even when a diagnostic query has records.
    assert json.loads(outputs[0].content)["tables_published"] == 0
    outputs = await publish([HumanMessage("show human records"), query_message(), diagnostic], ["q1"])
    assert len(outputs) == 2
    assert outputs[1].type == "activity"
    assert outputs[1].content[0]["result"]["term"] == "human"
    assert outputs[1].content[0]["result"]["total"] == 473


@pytest.mark.asyncio
async def test_rejects_unknown_and_previous_turn_query_ids_atomically() -> None:
    messages = [HumanMessage("previous question"), query_message("old"), HumanMessage("current question"), query_message("new")]
    for ids in (["old"], ["new", "forged"]):
        outputs = await publish(messages, ids)
        assert len(outputs) == 1
        assert not outputs[0].response_metadata["query_published"]


@pytest.mark.asyncio
async def test_publication_deduplicates_queries_and_is_once_per_turn() -> None:
    messages = [HumanMessage("show records"), query_message("first"), query_message("retry")]
    outputs = await publish(messages, ["first", "retry"])
    assert len(outputs[1].content) == 1
    repeated = await publish([*messages, *outputs], ["retry"])
    assert len(repeated) == 1
    # A new user turn can publish its own query.
    next_outputs = await publish([*messages, *outputs, HumanMessage("show again"), query_message("next")], ["next"])
    assert len(next_outputs) == 2


def test_presentation_schema_hides_server_state_and_requires_selected_ids() -> None:
    schema = show_query_results.tool_call_schema.model_json_schema()
    assert list(schema["properties"]) == ["query_ids"]
    assert schema["properties"]["query_ids"]["minItems"] == 1


class ToolCallingModel(FakeMessagesListChatModel):
    def bind_tools(self, *args: Any, **kwargs: Any) -> Any:
        return self


@pytest.mark.asyncio
@pytest.mark.parametrize("table_requested", [False, True])
async def test_graph_count_only_vs_explicit_result_publication(table_requested: bool) -> None:
    @tool
    def search_genbase() -> str:
        """Return a test GenBase query without a display."""
        return json.dumps({"query_id": "q1", "data": query_message().artifact["result"], "model_text": "query done"})

    responses = [AIMessage("", tool_calls=[{"name": "search_genbase", "args": {}, "id": "search"}])]
    if table_requested:
        responses.append(AIMessage("", tool_calls=[{"name": "show_query_results", "args": {"query_ids": ["q1"]}, "id": "publish"}]))
    responses.append(AIMessage("Found matching records." if table_requested else "473"))
    graph = build_simple_react_agent("genbase_test", ToolCallingModel(responses=responses), [search_genbase])
    output = await graph.ainvoke({"messages": [HumanMessage("show records" if table_requested else "how many? only the number")]})
    activities = [message for message in output["messages"] if message.type == "activity"]
    assert len(activities) == int(table_requested)
    assert output["messages"][-1].content == responses[-1].content
