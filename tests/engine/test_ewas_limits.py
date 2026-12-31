from __future__ import annotations

import json
from typing import Any

import pytest
from langchain_core.language_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, ToolMessage
from langchain_core.tools import BaseTool, tool

from dingent.engine.agents.ewas import compact_ewas_history, is_simple_lookup
from dingent.engine.agents.simple_agent import build_simple_react_agent

TRAITS = "ewas_atlas_search_traits"
GENES = "ewas_atlas_search_genes"
STUDIES = "ewas_atlas_search_studies"


class Model(FakeMessagesListChatModel):
    def bind_tools(self, *args: Any, **kwargs: Any) -> Any:
        return self


def query_tool(name: str, calls: list[tuple[str, str, int]], fail_first: bool = False) -> BaseTool:
    @tool(name)
    async def query(gene: str, limit: int = 10000000, offset: int = 0) -> str:
        """Return test records."""
        calls.append((name, gene, limit))
        if fail_first and len(calls) == 1:
            raise TimeoutError("timeout")
        return json.dumps({"total": 20, "offset": offset, "content": [{"trait": str(i), "notes": "large payload" * 100} for i in range(10)]})

    return query


def call(identifier: str, gene: str, name: str = TRAITS, **kwargs: int) -> dict[str, Any]:
    return {"name": name, "args": {"gene": gene, **kwargs}, "id": identifier}


@pytest.mark.asyncio
async def test_parallel_and_sequential_duplicates_and_summary() -> None:
    calls: list[tuple[str, str, int]] = []
    responses: list[BaseMessage] = [
        AIMessage("", tool_calls=[call("1", "ABCG1"), call("2", "ABCG1 ", limit=100, offset=0)]),
        AIMessage("", tool_calls=[call("3", "ABCG1")]),
        AIMessage("answer"),
    ]
    graph = build_simple_react_agent("ewas", Model(responses=responses), [query_tool(TRAITS, calls)])
    result = await graph.ainvoke({"messages": [HumanMessage("查询 ABCG1 关联哪些性状")]})
    assert calls == [(TRAITS, "ABCG1", 10)]
    messages = [msg for msg in result["messages"] if isinstance(msg, ToolMessage)]
    assert len(messages) == 3
    assert all(m.response_metadata.get("ewas_duplicate") for m in messages[1:])
    assert isinstance(messages[0].content, str)
    summary = json.loads(messages[0].content)
    assert summary["total"] == 20
    page = summary["first_page_summaries"][0]
    assert page["record_count"] == 10
    assert page["rows"] == [{"trait": str(i)} for i in range(10)]
    assert "large payload" not in messages[0].content
    activities = [msg for msg in result["messages"] if msg.type == "activity"]
    assert len(activities) == 1
    assert len(activities[0].content[0]["result"]["rows"]) == 10
    assert "large payload" in activities[0].content[0]["result"]["rows"][0]["notes"]


@pytest.mark.asyncio
async def test_distinct_conditions_share_turn_budget() -> None:
    calls: list[tuple[str, str, int]] = []
    responses: list[BaseMessage] = [
        AIMessage("", tool_calls=[call("1", "A"), call("2", "B"), call("3", "C")]),
        AIMessage("", tool_calls=[call("4", "A", GENES), call("5", "B", GENES), call("6", "C", STUDIES)]),
        AIMessage("answer"),
    ]
    graph = build_simple_react_agent("ewas", Model(responses=responses), [query_tool(name, calls) for name in (TRAITS, GENES, STUDIES)])
    await graph.ainvoke({"messages": [HumanMessage("比较不同基因的研究")]})
    assert sorted((name, gene) for name, gene, _ in calls) == sorted([(TRAITS, "A"), (TRAITS, "B"), (GENES, "A"), (GENES, "B")])


@pytest.mark.asyncio
async def test_failed_lookup_can_retry_once() -> None:
    calls: list[tuple[str, str, int]] = []
    responses = [AIMessage("", tool_calls=[call(str(n), "ABCG1")]) for n in range(3)]
    graph = build_simple_react_agent("ewas", Model(responses=[*responses, AIMessage("answer")]), [query_tool(TRAITS, calls, True)])
    result = await graph.ainvoke({"messages": [HumanMessage("查找 ABCG1 的关联性状")]})
    assert len(calls) == 2
    assert len([m for m in result["messages"] if m.type == "activity"]) == 1


def test_history_only_compacts_prior_ewas_results() -> None:
    old = ToolMessage("full record", tool_call_id="old", artifact={"source": TRAITS, "result": {"total": 31}})
    current = HumanMessage("查找吸烟相关文献")
    compact = compact_ewas_history([old, current, old])
    assert compact[0].content != old.content and compact[2] is old
    assert is_simple_lookup([current])
    assert not is_simple_lookup([current, HumanMessage("查询并分析这些结果的机制")])
