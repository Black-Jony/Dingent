from typing import Any

import pytest
from langchain_core.messages import AIMessage, HumanMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import END, START, StateGraph
from pytest_mock import MockerFixture

from dingent.core.workflows.graph_factory import GraphFactory
from dingent.engine.agents.state import MainState


@pytest.mark.asyncio
async def test_every_turn_starts_at_entry_and_keeps_history(mocker: MockerFixture) -> None:
    entries: list[str] = []
    histories: list[list[Any]] = []

    async def invoke(state: dict[str, Any], config: Any) -> dict[str, Any]:
        assert config["recursion_limit"] == 1000
        entries.append(state["active_agent"])
        histories.append(list(state["messages"]))
        # Simulate a successful handoff and a final response from the downstream agent.
        return {"active_agent": "database", "messages": [AIMessage(content="Answer", id=f"answer-{len(entries)}")]}

    swarm = mocker.Mock()
    swarm.ainvoke = mocker.AsyncMock(side_effect=invoke)
    factory = GraphFactory(mocker.Mock())
    graph = StateGraph(MainState)
    graph.add_node("swarm", factory._create_safe_swarm_node(swarm, mocker.Mock(), "translator"))
    graph.add_edge(START, "swarm")
    graph.add_edge("swarm", END)
    compiled = graph.compile(checkpointer=InMemorySaver())
    config = {"configurable": {"thread_id": "test-entry"}}
    await compiled.ainvoke({"messages": [HumanMessage(content="First", id="first")]}, config)
    assert (await compiled.aget_state(config)).values["active_agent"] == "database"
    await compiled.ainvoke({"messages": [HumanMessage(content="Second", id="second")]}, config)
    assert entries == ["translator", "translator"]
    assert [message.content for message in histories[1]] == ["First", "Answer", "Second"]
