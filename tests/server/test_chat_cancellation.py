import asyncio

import pytest
from ag_ui.core import RunAgentInput
from langchain_core.language_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage
from langchain_core.tools import tool
from langgraph.checkpoint.memory import InMemorySaver
from langgraph_swarm import create_swarm

from dingent.engine.agents.simple_agent import build_simple_react_agent
from dingent.engine.agents.state import MainState
from dingent.server.copilot.agents import DingLangGraphAGUIAgent
from dingent.server.services.chat_runs import ChatRuns


class ModelWithTools(FakeMessagesListChatModel):
    def bind_tools(self, tools, **kwargs):
        return self


@pytest.mark.asyncio
async def test_stop_during_tool_then_ask_new_question_without_resuming_old_answer() -> None:
    started = asyncio.Event()

    @tool
    async def slow_tool() -> str:
        """Wait for a slow external service."""
        started.set()
        await asyncio.Event().wait()
        return "old result"

    model = ModelWithTools(
        responses=[
            AIMessage(content="", tool_calls=[{"name": "slow_tool", "args": {}, "id": "old-call"}]),
            AIMessage(content="answer to new question"),
        ]
    )
    graph = create_swarm(
        agents=[build_simple_react_agent("agent", model, [slow_tool])],
        state_schema=MainState,
        default_active_agent="agent",
        context_schema=dict,
    ).compile(checkpointer=InMemorySaver())
    runs = ChatRuns()

    def request(run_id: str, messages: list[dict]) -> RunAgentInput:
        return RunAgentInput(thread_id="thread", run_id=run_id, state={}, messages=messages, tools=[], context=[], forwarded_props={})

    first = request("old", [{"id": "hello", "role": "user", "content": "hello"}])
    old_agent = DingLangGraphAGUIAgent(name="test", graph=graph)

    async def consume_old():
        return [event async for event in runs.stream("thread", "old", old_agent.run(first), on_stop=lambda: old_agent.discard_stopped_turn(first))]

    consumer = asyncio.create_task(consume_old())
    await asyncio.wait_for(started.wait(), 5)
    await runs.stop("thread", "old")
    await asyncio.wait_for(consumer, 2)
    stopped_state = await graph.aget_state({"configurable": {"thread_id": "thread"}})
    assert [message.id for message in stopped_state.values["messages"]] == ["hello"]
    second = request(
        "next",
        [
            {"id": "hello", "role": "user", "content": "hello"},
            {"id": "today", "role": "user", "content": "What day is it?"},
        ],
    )
    events = [event async for event in runs.stream("thread", "next", DingLangGraphAGUIAgent(name="test", graph=graph).run(second))]
    assert any("answer to new question" in str(event) for event in events)
    assert not any(getattr(event, "tool_call_name", None) == "slow_tool" for event in events)
