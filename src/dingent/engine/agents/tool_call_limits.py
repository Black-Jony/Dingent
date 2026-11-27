"""Plugin-configured call budgets persisted on the current user message."""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Mapping
from copy import deepcopy
from dataclasses import replace
from typing import Any

from langchain.agents.middleware import AgentMiddleware, AgentState, ModelRequest, ModelResponse
from langchain.agents.middleware.types import ModelCallResult, ToolCallRequest
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langchain_core.tools import BaseTool
from langgraph.config import get_config
from langgraph.runtime import Runtime
from langgraph.types import Command

BUDGET_METADATA = "dingent_tool_call_budgets"


def _run_id() -> str:
    return str(get_config().get("configurable", {}).get("tool_limit_run_id", ""))


def _user_message(state: Mapping[str, Any]) -> HumanMessage | None:
    return next((message for message in reversed(state.get("messages", [])) if isinstance(message, HumanMessage)), None)


class PerTurnToolLimits(AgentMiddleware):
    def __init__(self, tools: list[BaseTool]) -> None:
        self._limits: dict[str, tuple[str, int]] = {}
        for tool in tools:
            metadata = tool.metadata or {}
            limit = metadata.get("dingent_max_calls_per_turn")
            if type(limit) is int and limit > 0:
                self._limits[tool.name] = (str(metadata.get("dingent_call_limit_key", tool.name)), limit)

    async def awrap_model_call(self, request: ModelRequest, handler: Callable[[ModelRequest], Awaitable[ModelResponse]]) -> ModelCallResult:
        user = _user_message({"messages": request.messages})
        budgets = user.response_metadata.get(BUDGET_METADATA, {}) if user else {}
        exhausted = {name for name, (key, limit) in self._limits.items() if len(budgets.get(key, [])) >= limit}
        # Do not keep offering an exhausted tool to the model. The tool wrapper
        # still enforces the limit if a model nevertheless produces a stale call.
        available = [item for item in request.tools if (item.name if isinstance(item, BaseTool) else item.get("name")) not in exhausted]
        return await handler(request.override(tools=available))

    async def aafter_model(self, state: AgentState, runtime: Runtime) -> dict[str, Any] | None:
        # Reserve slots in a checkpointed graph step BEFORE any external I/O.
        # First-in-batch ordering also covers parallel duplicate tool requests.
        user = _user_message(state)
        message = state["messages"][-1]
        if user is None or not isinstance(message, AIMessage):
            return None
        metadata = deepcopy(user.response_metadata)
        budgets = metadata.setdefault(BUDGET_METADATA, {})
        changed = False
        for call in message.tool_calls:
            policy = self._limits.get(call["name"])
            if policy is None:
                continue
            key, limit = policy
            reservations = budgets.setdefault(key, [])
            if len(reservations) < limit and not any(item["id"] == call["id"] for item in reservations):
                reservations.append({"id": call["id"], "run": _run_id(), "attempted": False})
                changed = True
        if changed:
            return {"messages": [user.model_copy(update={"response_metadata": metadata})]}
        return None

    async def awrap_tool_call(self, request: ToolCallRequest, handler: Callable[[ToolCallRequest], Awaitable[ToolMessage | Command[Any]]]) -> ToolMessage | Command[Any]:
        name = request.tool_call["name"]
        policy = self._limits.get(name)
        if policy is None:
            return await handler(request)
        key, _ = policy
        user = _user_message(request.state)
        reservations = user.response_metadata.get(BUDGET_METADATA, {}).get(key, []) if user else []
        reservation = next((item for item in reservations if item["id"] == request.tool_call["id"]), None)
        if reservation is None or reservation["run"] != _run_id() or reservation["attempted"]:
            return ToolMessage(
                content="本轮该工具的调用次数已达上限。不要再次调用或重试；请根据已有信息直接继续处理用户请求。",
                name=name,
                tool_call_id=request.tool_call["id"],
                status="error",
                response_metadata={"tool_call_limit_exceeded": True},
            )
        # No await between checking and claiming a reservation.
        reservation["attempted"] = True
        try:
            result = await handler(request)
        except Exception as error:
            result = ToolMessage(content=f"Execution Error: {error}", name=name, tool_call_id=request.tool_call["id"], status="error")
        assert user is not None
        updated_user = user.model_copy(update={"response_metadata": deepcopy(user.response_metadata)})
        if isinstance(result, Command):
            update = dict(result.update or {})
            update["messages"] = [updated_user, *update.get("messages", [])]
            return replace(result, update=update)
        return Command(update={"messages": [updated_user, result]})
