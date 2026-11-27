import json
from types import SimpleNamespace
from typing import Any, cast

import pytest
from langchain.agents.middleware.types import ToolCallRequest
from langchain_core.messages import HumanMessage, ToolMessage
from langgraph.types import Command
from pytest_mock import MockerFixture

from dingent.engine.agents.query_presentation import show_query_results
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
    from dingent.engine.agents.query_presentation import make_query_artifact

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
