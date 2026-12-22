import json
from typing import Any

import pytest
from langchain_core.language_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langchain_core.tools import tool
from pytest_mock import MockerFixture

from dingent.engine.agents.query_presentation import make_query_artifact as make_generic_artifact
from dingent.engine.agents.query_presentation import show_query_results
from dingent.engine.agents.simple_agent import build_simple_react_agent


def make_query_artifact(data: dict[str, Any], query: dict[str, Any], query_id: str | None = None) -> tuple[dict[str, Any], str]:
    return make_generic_artifact(
        source="GWH",
        query=query,
        data=data,
        summary={key: value for key, value in data.items() if key != "data"},
        query_id=query_id,
        displays=[{"type": "gwh-search", "result": data, "query": query}] if data["totalHits"] and data["data"] else [],
    )


class ToolCallingModel(FakeMessagesListChatModel):
    def bind_tools(self, *args: Any, **kwargs: Any) -> Any:
        return self


@pytest.mark.asyncio
@pytest.mark.parametrize("show", [False, True])
@pytest.mark.parametrize("total", [0, 23143])
async def test_gwh_graph_publishes_each_result_once(show: bool, total: int, mocker: MockerFixture) -> None:
    @tool
    def search_gwh_assemblies() -> str:
        """Query GWH assemblies."""
        return json.dumps({"totalHits": total, "page": 1, "length": 1, "data": [{"title": "assembly", "attrs": {"accession": "A.1"}}] if total else []})

    # Use a fixed identifier so the simulated model can select the query.

    responses = [AIMessage("", tool_calls=[{"id": "query", "name": "search_gwh_assemblies", "args": {}}])]
    if show:
        responses.append(AIMessage("", tool_calls=[{"id": "publish", "name": "show_query_results", "args": {"query_ids": ["fixed"]}}]))
    responses.append(AIMessage(f"Found {total} records." if show else str(total)))

    mocker.patch("dingent.engine.agents.query_presentation.uuid4", return_value="fixed")
    graph = build_simple_react_agent("gwh", ToolCallingModel(responses=responses), [search_gwh_assemblies])
    result = await graph.ainvoke({"messages": [HumanMessage("list records" if show else "count only")]})
    activities = [message for message in result["messages"] if message.type == "activity"]
    assert len(activities) == 1
    assert activities[0].content[0]["result"]["totalHits"] == total
    assert result["messages"][-1].content == responses[-1].content


@pytest.mark.asyncio
async def test_rejects_previous_queries_and_suppresses_empty_and_duplicate_publication() -> None:
    artifact, summary = make_query_artifact({"totalHits": 0, "data": [], "page": 1, "length": 10}, {"species": "Plants"}, "empty")
    query = ToolMessage(summary, tool_call_id="query", artifact=artifact)

    async def publish(messages: list[Any], ids: list[str]) -> list[Any]:
        result = await show_query_results.ainvoke({"type": "tool_call", "id": "publish", "name": "show_query_results", "args": {"query_ids": ids, "state": {"messages": messages}}})
        return result.update["messages"]

    messages = [HumanMessage("list"), query]
    output = await publish(messages, ["empty"])
    assert len(output) == 1
    assert json.loads(output[0].content)["tables_published"] == 0
    assert len(await publish([*messages, *output], ["empty"])) == 1
    stale = await publish([*messages, HumanMessage("new question")], ["empty"])
    assert not stale[0].response_metadata["query_published"]
