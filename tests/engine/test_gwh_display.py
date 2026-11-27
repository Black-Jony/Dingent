from __future__ import annotations

import json
from types import SimpleNamespace
from typing import cast

import pytest
from langchain.agents.middleware.types import ToolCallRequest
from langchain_core.messages import ToolMessage
from pytest_mock import MockerFixture

from dingent.engine.agents.simple_agent import DingMiddleware


@pytest.mark.asyncio
async def test_gwh_structured_page_survives_middleware(mocker: MockerFixture) -> None:
    page = {"totalHits": 11, "length": 10, "page": 1, "data": [{"title": "first", "attrs": {"accession": "first.1"}}]}
    args = {"species": "Animals"}
    request = cast(
        ToolCallRequest, SimpleNamespace(tool_call={"id": "gwh-call", "args": args}, tool=SimpleNamespace(name="search_gwh_assemblies", metadata={"dingent_auto_table": False}))
    )
    handler = mocker.AsyncMock(return_value=ToolMessage(content="Tool executed", tool_call_id="gwh-call", artifact={"structured_content": page}))
    command = await DingMiddleware().awrap_tool_call(request, handler)
    messages = command.update["messages"]
    summary = json.loads(messages[0].content)
    assert summary["totalHits"] == 11
    assert "data" not in summary
    assert summary["query_id"]
    assert len(messages) == 1
    assert messages[0].artifact["result"] == page
    assert messages[0].artifact["query"] == args
