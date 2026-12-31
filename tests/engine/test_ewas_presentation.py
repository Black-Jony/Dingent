from __future__ import annotations

import json
from typing import Any

import pytest
from langchain_core.language_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.tools import tool

from dingent.engine.agents.ewas import DATAHUB, EWAS_TOOLS, ewas_display
from dingent.engine.agents.simple_agent import build_simple_react_agent


class EwasModel(FakeMessagesListChatModel):
    def bind_tools(self, *args: Any, **kwargs: Any) -> Any:
        return self


@pytest.mark.asyncio
@pytest.mark.parametrize("name", ["ewas_atlas_search_traits", DATAHUB])
async def test_ewas_auto_display(name: str) -> None:
    @tool(name)
    def search() -> str:
        """Search EWAS."""
        return json.dumps({"total": 31, "content": [{"id": i} for i in range(31)]})

    model = EwasModel(responses=[AIMessage("", tool_calls=[{"id": "query", "name": name, "args": {}}]), AIMessage("31 records")])
    result = await build_simple_react_agent("ewas", model, [search]).ainvoke({"messages": [HumanMessage("show data")]})
    activities = [message for message in result["messages"] if message.type == "activity"]
    assert len(activities) == 1
    display = activities[0].content[0]
    assert display["type"] == "ewas-search"
    assert display["result"]["total"] == 31
    assert len(display["result"]["rows"]) == 10


@pytest.mark.parametrize("name", EWAS_TOOLS)
def test_ewas_filters_and_status(name: str) -> None:
    query = {"offset": 10, "size": 10, "gene": "TP53"}
    display = ewas_display(name, query, {"total": 11, "content": [{"gene": "TP53"}]})
    assert display and display["result"]["page"] == 2
    assert display["query"] == {"gene": "TP53"}
    assert ewas_display(name, query, {"status": "needs_confirmation", "content": [], "total": 0}) is None
    assert ewas_display(name, query, {"total": 0, "content": []}) is not None
    assert ewas_display("another_search", query, {"total": 11, "content": []}) is None
