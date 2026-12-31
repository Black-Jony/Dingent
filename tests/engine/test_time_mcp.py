from __future__ import annotations

import json
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastmcp import Client
from fastmcp.exceptions import ToolError
from langchain_core.language_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from dingent.engine.agents.simple_agent import build_simple_react_agent
from dingent.engine.agents.time_mcp import get_current_time, time_server


@pytest.mark.asyncio
@pytest.mark.parametrize(("args", "zone", "hours"), [({}, "Asia/Shanghai", 8), ({"timezone": "UTC"}, "UTC", 0), ({"timezone": "Asia/Kathmandu"}, "Asia/Kathmandu", 5.75)])
async def test_clock_reads_live_time(args: dict[str, str], zone: str, hours: float) -> None:
    before = datetime.now(UTC).replace(microsecond=0)
    result = json.loads(await get_current_time.ainvoke(args))
    timestamp = datetime.fromisoformat(result["datetime"])
    assert before <= timestamp <= datetime.now(UTC)
    assert timestamp.utcoffset() == timedelta(hours=hours)
    assert result["timezone"] == zone
    assert result["weekday"] == timestamp.strftime("%A")


@pytest.mark.asyncio
async def test_clock_rejects_unknown_timezone() -> None:
    async with Client(time_server) as client:
        assert [item.name for item in await client.list_tools()] == ["get_current_time"]
        with pytest.raises(ToolError, match="IANA"):
            await client.call_tool("get_current_time", {"timezone": "Invalid/Zone"})


@pytest.mark.asyncio
async def test_ewas_agent_calls_clock_without_table() -> None:
    class ClockModel(FakeMessagesListChatModel):
        def bind_tools(self, tools: Sequence[Any], **kwargs: Any) -> Any:
            assert sum(t.name == "get_current_time" for t in tools) == 1
            return self

    request = AIMessage("", tool_calls=[{"name": "get_current_time", "args": {}, "id": "clock"}])
    graph = build_simple_react_agent("ewas", ClockModel(responses=[request, AIMessage("done")]), [])
    result = await graph.ainvoke({"messages": [HumanMessage("现在几点了？")]})
    (response,) = [message for message in result["messages"] if isinstance(message, ToolMessage)]
    assert response.status == "success"
    assert "Asia/Shanghai" in response.content
    assert response.artifact is None
