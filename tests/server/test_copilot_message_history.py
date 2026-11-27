from __future__ import annotations

from collections.abc import AsyncIterator
from types import SimpleNamespace
from typing import Any, cast

import pytest
from ag_ui.core import AssistantMessage, BaseEvent, EventType, MessagesSnapshotEvent
from langchain_core.messages import AIMessage, AIMessageChunk, HumanMessage
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.graph import START, MessagesState, StateGraph
from pytest_mock import MockerFixture

from dingent.server.copilot.agents import DingLangGraphAGUIAgent, ding_langchain_messages_to_agui, ding_resolve_reasoning_content


@pytest.mark.parametrize("arguments", ['{"text":', "[]", "null"])
@pytest.mark.asyncio
async def test_interrupted_tool_arguments_do_not_break_the_next_question(arguments: str) -> None:
    from ag_ui.core import RunAgentInput

    request = RunAgentInput(
        thread_id="thread",
        run_id="next",
        state={},
        tools=[],
        context=[],
        forwarded_props={},
        messages=[
            {"id": "old-user", "role": "user", "content": "hello"},
            {
                "id": "partial",
                "role": "assistant",
                "toolCalls": [
                    {"id": "incomplete", "type": "function", "function": {"name": "translate", "arguments": arguments}},
                ],
            },
            {"id": "orphan", "role": "tool", "toolCallId": "incomplete", "content": "interrupted"},
            {"id": "new-user", "role": "user", "content": "What day is it?"},
        ],
    )

    async def answer(state: MessagesState) -> dict[str, list[AIMessage]]:
        assert [message.id for message in state["messages"]] == ["old-user", "new-user"]
        assert state["messages"][-1].content == "What day is it?"
        return {"messages": [AIMessage(id="answer", content="Today is Friday.")]}

    builder = StateGraph(MessagesState)
    builder.add_node("answer", answer)
    builder.add_edge(START, "answer")
    agent = DingLangGraphAGUIAgent(name="test", graph=builder.compile(checkpointer=InMemorySaver()))

    events = [event async for event in cast(AsyncIterator[BaseEvent], agent.run(request))]
    assert events[-1].type == EventType.RUN_FINISHED
    snapshot = next(event for event in reversed(events) if isinstance(event, MessagesSnapshotEvent))
    assert [message.id for message in snapshot.messages] == ["old-user", "new-user", "answer"]


@pytest.mark.parametrize(
    "content",
    [
        "Still 9 apples.",
        ["", {"type": "thinking", "thinking": "Count"}, {"type": "thinking", "thinking": " carefully."}, "Still 9 apples."],
        ["Still ", {"type": "text", "text": "9"}, {"type": "image_url", "image_url": {"url": "https://example.com/apple.png"}}, " apples."],
        [{"type": "text", "text": "Still "}, {"type": "text", "text": "9 apples."}],
    ],
)
def test_history_preserves_all_assistant_text_blocks(content: str | list[str | dict[str, Any]]) -> None:
    message = AIMessage(id="answer", content=content)
    original = message.model_dump()

    result = ding_langchain_messages_to_agui([message])[0]

    assert isinstance(result, AssistantMessage)
    assert result.content is not None
    assert result.content.endswith("Still 9 apples.")
    assert result.id == "answer"
    assert message.model_dump() == original


@pytest.mark.parametrize("message_type", [AIMessage, AIMessageChunk])
def test_reasoning_joins_thinking_blocks_after_string_content(message_type: type[AIMessage] | type[AIMessageChunk]) -> None:
    message = message_type(content=["", {"type": "thinking", "thinking": "Count"}, {"type": "thinking", "thinking": " carefully."}, "9"])

    reasoning = ding_resolve_reasoning_content(message)

    assert reasoning is not None
    assert reasoning["text"] == "Count carefully."


def test_reasoning_accepts_leading_nonempty_string() -> None:
    assert ding_resolve_reasoning_content(AIMessage(content=["Just an answer."])) is None


def test_history_keeps_reasoning_separate_from_answer_and_preserves_tools() -> None:
    message = AIMessage(
        id="answer",
        content=["", {"type": "thinking", "thinking": "Count"}, {"type": "thinking", "thinking": " carefully."}, "9"],
        tool_calls=[{"id": "call-1", "name": "count", "args": {"number": 9}}],
    )

    result = ding_langchain_messages_to_agui([message])[0]

    assert isinstance(result, AssistantMessage)
    assert result.content is not None
    thinking, answer = result.content.split("</thinking>\n")
    assert thinking.removeprefix("<thinking>").strip() == "Count carefully."
    assert answer == "9"
    assert result.tool_calls is not None
    assert result.tool_calls[0].id == "call-1"
    assert result.tool_calls[0].function.name == "count"


def test_reasoning_metadata_takes_precedence_over_content_blocks() -> None:
    message = AIMessage(content=[{"type": "thinking", "thinking": "Count"}, "9"], additional_kwargs={"reasoning_content": "Full reasoning"})

    reasoning = ding_resolve_reasoning_content(message)

    assert reasoning is not None
    assert reasoning["text"] == "Full reasoning"


@pytest.mark.asyncio
async def test_thread_history_replays_all_three_answers(mocker: MockerFixture) -> None:
    messages = []
    for index, answer in enumerate(["Wonders of the world.", "9 apples.", "8 apples."]):
        messages.extend(
            [
                HumanMessage(id=f"user-{index}", content=f"Question {index}"),
                AIMessage(id=f"answer-{index}", content=["", {"type": "thinking", "thinking": "Think"}, answer]),
            ]
        )
    graph = mocker.MagicMock()
    graph.config = {}
    graph.aget_state = mocker.AsyncMock(return_value=SimpleNamespace(values={"messages": messages}))
    agent = DingLangGraphAGUIAgent(name="test", graph=graph)

    events = [event async for event in cast(AsyncIterator[BaseEvent], agent.get_thread_messages("thread-1", "history-1"))]

    assert [event.type for event in events] == [EventType.RUN_STARTED, EventType.MESSAGES_SNAPSHOT, EventType.RUN_FINISHED]
    snapshot = events[1]
    assert isinstance(snapshot, MessagesSnapshotEvent)
    assert len(snapshot.messages) == 6
    answers = [message.content or "" for message in snapshot.messages if isinstance(message, AssistantMessage)]
    assert [answer.split("</thinking>\n")[-1] for answer in answers] == ["Wonders of the world.", "9 apples.", "8 apples."]
