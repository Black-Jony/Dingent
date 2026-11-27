from __future__ import annotations

import asyncio
from typing import Any

import pytest
from langchain_core.language_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langchain_core.tools import tool
from langgraph.checkpoint.memory import InMemorySaver
from langgraph_swarm import create_swarm
from pydantic import Field

from dingent.engine.agents.simple_agent import build_simple_react_agent
from dingent.engine.agents.state import MainState
from dingent.engine.agents.tools import create_handoff_tool
from dingent.server.copilot.agents import DingLangGraphAGUIAgent


class ModelWithTools(FakeMessagesListChatModel):
    bound_tool_names: list[list[str]] = Field(default_factory=list)

    def bind_tools(self, tools, **kwargs):
        self.bound_tool_names.append([item.name for item in tools])
        return self


def call(identifier: str, name: str = "prefix_translate_to_english") -> dict[str, Any]:
    return {"name": name, "args": {}, "id": identifier}


def build(responses: list[AIMessage], tools: list):
    agent = build_simple_react_agent("agent", ModelWithTools(responses=responses), tools)
    return create_swarm(agents=[agent], state_schema=MainState, default_active_agent="agent", context_schema=dict).compile(checkpointer=InMemorySaver())


@pytest.mark.asyncio
@pytest.mark.parametrize("error", [None, TimeoutError("timeout"), OSError("502")])
async def test_only_one_actual_attempt_even_after_failure_and_other_tools_continue(error: Exception | None) -> None:
    attempts = 0
    searches = 0

    @tool("prefix_translate_to_english")
    async def translate() -> str:
        """Translate the question."""
        nonlocal attempts
        attempts += 1
        await asyncio.sleep(0)
        if error:
            raise error
        return "translated"

    translate.metadata = {"dingent_max_calls_per_turn": 1, "dingent_call_limit_key": "translation:translate_to_english"}

    @tool
    async def search() -> str:
        """Query records."""
        nonlocal searches
        searches += 1
        return "records"

    graph = build(
        [
            AIMessage(content="", tool_calls=[call("first")]),
            AIMessage(content="", tool_calls=[call("retry")]),
            AIMessage(content="", tool_calls=[call("search1", "search"), call("search2", "search")]),
            AIMessage(content="answer"),
        ],
        [translate, search],
    )
    result = await graph.ainvoke({"messages": [HumanMessage(id="question", content="question")]}, {"configurable": {"thread_id": "thread", "tool_limit_run_id": "run"}})
    assert attempts == 1
    assert searches == 2
    assert result["messages"][-1].content == "answer"
    denied = next(message for message in result["messages"] if isinstance(message, ToolMessage) and message.tool_call_id == "retry")
    assert denied.status == "error"
    assert denied.response_metadata["tool_call_limit_exceeded"]


@pytest.mark.asyncio
async def test_parallel_requests_are_limited_and_new_questions_and_threads_reset_the_budget() -> None:
    attempts = 0

    @tool("translate")
    async def translate() -> str:
        """Translate text."""
        nonlocal attempts
        attempts += 1
        await asyncio.sleep(0.01)
        return "translated"

    translate.metadata = {"dingent_max_calls_per_turn": 1}
    responses = []
    for index in range(3):
        responses.extend([AIMessage(content="", tool_calls=[call(f"one-{index}", "translate"), call(f"two-{index}", "translate")]), AIMessage(content=f"answer-{index}")])
    graph = build(responses, [translate])
    for thread, user, run in [("a", "first", "r1"), ("a", "second", "r2"), ("b", "first", "r3")]:
        await graph.ainvoke({"messages": [HumanMessage(id=user, content="same text")]}, {"configurable": {"thread_id": thread, "tool_limit_run_id": run}})
    assert attempts == 3


@pytest.mark.asyncio
async def test_cancelled_attempt_is_not_retried_when_the_same_turn_is_resumed() -> None:
    attempts = 0
    started = asyncio.Event()

    @tool("translate")
    async def translate() -> str:
        """Translate text."""
        nonlocal attempts
        attempts += 1
        started.set()
        await asyncio.Event().wait()
        return "translated"

    translate.metadata = {"dingent_max_calls_per_turn": 1}
    graph = build(
        [AIMessage(content="", tool_calls=[call("one", "translate")]), AIMessage(content="", tool_calls=[call("retry", "translate")]), AIMessage(content="answer")], [translate]
    )
    config = {"configurable": {"thread_id": "thread", "tool_limit_run_id": "old"}}
    running = asyncio.create_task(graph.ainvoke({"messages": [HumanMessage(id="question", content="question")]}, config))
    await asyncio.wait_for(started.wait(), 5)
    running.cancel()
    with pytest.raises(asyncio.CancelledError):
        await running
    result = await asyncio.wait_for(graph.ainvoke(None, {"configurable": {"thread_id": "thread", "tool_limit_run_id": "resumed"}}), 5)
    assert attempts == 1
    assert result["messages"][-1].content == "answer"


@pytest.mark.asyncio
async def test_stop_cleanup_preserves_budget_for_the_same_question() -> None:
    from ag_ui.core import RunAgentInput

    attempts = 0
    started = asyncio.Event()

    @tool("translate")
    async def translate() -> str:
        """Translate text."""
        nonlocal attempts
        attempts += 1
        started.set()
        await asyncio.Event().wait()
        return "translated"

    translate.metadata = {"dingent_max_calls_per_turn": 1}
    graph = build(
        [AIMessage(content="", tool_calls=[call("one", "translate")]), AIMessage(content="", tool_calls=[call("retry", "translate")]), AIMessage(content="answer")], [translate]
    )
    config = {"configurable": {"thread_id": "thread", "tool_limit_run_id": "old"}}
    running = asyncio.create_task(graph.ainvoke({"messages": [HumanMessage(id="question", content="question")]}, config))
    await asyncio.wait_for(started.wait(), 5)
    running.cancel()
    with pytest.raises(asyncio.CancelledError):
        await running
    request = RunAgentInput(
        thread_id="thread", run_id="old", messages=[{"id": "question", "role": "user", "content": "question"}], state={}, tools=[], context=[], forwarded_props={}
    )
    await DingLangGraphAGUIAgent(name="test", graph=graph).discard_stopped_turn(request)
    result = await asyncio.wait_for(graph.ainvoke({"messages": []}, {"configurable": {"thread_id": "thread", "tool_limit_run_id": "new"}}), 5)
    assert attempts == 1
    assert result["messages"][-1].content == "answer"


@pytest.mark.asyncio
async def test_handoff_does_not_give_another_agent_a_fresh_translation_budget() -> None:
    attempts = 0

    @tool("translate")
    async def translate() -> str:
        """Translate text."""
        nonlocal attempts
        attempts += 1
        return "translated"

    translate.metadata = {"dingent_max_calls_per_turn": 1, "dingent_call_limit_key": "plugin:translate"}
    handoff = create_handoff_tool("b", "Continue with agent B", lambda *args, **kwargs: None)
    agent_a = build_simple_react_agent(
        "a",
        ModelWithTools(
            responses=[
                AIMessage(content="", tool_calls=[call("first", "translate")]),
                AIMessage(content="", tool_calls=[call("handoff", handoff.name)]),
            ]
        ),
        [translate, handoff],
    )
    agent_b = build_simple_react_agent("b", ModelWithTools(responses=[AIMessage(content="", tool_calls=[call("second", "translate")]), AIMessage(content="answer")]), [translate])
    graph = create_swarm(agents=[agent_a, agent_b], state_schema=MainState, default_active_agent="a", context_schema=dict).compile(checkpointer=InMemorySaver())
    result = await graph.ainvoke({"messages": [HumanMessage(id="question", content="question")]}, {"configurable": {"thread_id": "thread", "tool_limit_run_id": "run"}})
    assert attempts == 1
    assert result["messages"][-1].content == "answer"


@pytest.mark.asyncio
async def test_exhausted_tool_is_no_longer_offered_to_the_model() -> None:
    @tool("translate")
    async def translate() -> str:
        """Translate text."""
        raise TimeoutError("timeout")

    translate.metadata = {"dingent_max_calls_per_turn": 1}
    model = ModelWithTools(responses=[AIMessage(content="", tool_calls=[call("first", "translate")]), AIMessage(content="answer without translation")])
    agent = build_simple_react_agent("agent", model, [translate])
    result = await agent.ainvoke({"messages": [HumanMessage(content="question")]})
    assert "translate" in model.bound_tool_names[0]
    assert "translate" not in model.bound_tool_names[1]
    assert result["messages"][-1].content == "answer without translation"
