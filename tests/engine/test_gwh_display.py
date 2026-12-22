from __future__ import annotations

import json
from types import SimpleNamespace
from typing import cast

import pytest
from langchain.agents.middleware.types import ToolCallRequest
from langchain_core.messages import ToolMessage
from langgraph.types import Command
from pytest_mock import MockerFixture

from dingent.engine.agents.simple_agent import DingMiddleware


@pytest.mark.asyncio
@pytest.mark.parametrize("success", [True, False])
async def test_gwh_structured_page_survives_middleware(mocker: MockerFixture, success: bool) -> None:
    page = {"totalHits": 11, "length": 10, "page": 1, "data": [{"title": "first", "attrs": {"accession": "first.1"}}]}
    args = {"species": "Animals"}
    request = cast(
        ToolCallRequest, SimpleNamespace(tool_call={"id": "gwh-call", "args": args}, tool=SimpleNamespace(name="search_gwh_assemblies", metadata={"dingent_auto_table": False}))
    )
    result = ToolMessage(content="Tool executed", tool_call_id="gwh-call", artifact={"structured_content": page}, status="success" if success else "error")
    command = await DingMiddleware().awrap_tool_call(request, mocker.AsyncMock(return_value=result))
    if not success:
        assert command is result
        return
    assert isinstance(command, Command)
    messages = command.update["messages"]
    summary = json.loads(messages[0].content)
    assert summary["totalHits"] == 11
    assert "data" not in summary
    assert summary["query_id"]
    assert len(messages) == 2
    assert messages[0].artifact["result"] == page
    assert messages[0].artifact["query"] == args
    assert summary["first_page_summaries"][0]["record_count"] == 1
    assert messages[1].content == [{"type": "gwh-search", "title": "GWH", "result": page, "query": args}]
