from __future__ import annotations

import json
from typing import Annotated, Any
from uuid import uuid4

from langchain_core.messages import HumanMessage, ToolMessage
from langchain_core.tools import InjectedToolCallId, tool
from langgraph.prebuilt import InjectedState
from langgraph.types import Command
from pydantic import Field

from dingent.engine.agents.messages import ActivityMessage

QUERY_ARTIFACT_TYPE = "query-result"
QUERY_INSTRUCTION = (
    "此工具结果仅供分析，不自动展示。统计数量、只要数字、内部排查时直接用命中数或数据摘要回答，不调用展示工具。"
    "仅当用户需要查看数据列表时，在查询结束后调用 show_query_results，传入符合用户条件的 query_id。"
    "零命中时简要说明结果，不展示空表，不自行放宽条件。不得将排查结果作为原条件的命中结果。"
    "数据表由展示工具生成，不要在回答正文重复生成 Markdown 数据表。"
)


def make_query_artifact(
    *, source: str, query: dict[str, Any], data: Any, summary: dict[str, Any], displays: list[dict[str, Any]], query_id: str | None = None
) -> tuple[dict[str, Any], str]:
    query_id = query_id or str(uuid4())
    artifact = {"type": QUERY_ARTIFACT_TYPE, "query_id": query_id, "source": source, "query": query, "result": data, "displays": displays}
    model_summary = {**summary, "query_id": query_id, "source": source, "display_instruction": QUERY_INSTRUCTION}
    return artifact, json.dumps(model_summary, ensure_ascii=False, default=str)


@tool(
    description=(
        "展示本轮工具查询的最终数据列表。仅在用户要求查看/列出数据或选择下载记录时使用。"
        "用户问有多少条、统计数量、只要数字或只要文字说明时禁止调用；查询工具的摘要已足够回答。"
        "在所有检索结束后调用一次，query_ids 只能选本轮查询工具返回且满足用户原条件的 query_id。"
        "不要发布诊断、试探或未经用户同意放宽条件后的查询。多个列表仅用于用户明确要求的多组结果。"
        "后端负责查找、校验和生成展示数据，不能自行构造记录；空结果不生成表格。"
    )
)
async def show_query_results(
    query_ids: Annotated[list[str], Field(min_length=1, max_length=10, description="本轮需要展示的最终查询编号；数量统计不调用此工具。")],
    state: Annotated[dict[str, Any], InjectedState],
    tool_call_id: Annotated[str, InjectedToolCallId],
) -> Command[Any]:
    """Publish explicitly selected query results from the current user turn."""
    messages = state.get("messages", [])
    last_user = next((index for index in range(len(messages) - 1, -1, -1) if isinstance(messages[index], HumanMessage)), None)

    def reply(content: str, published: bool = False) -> ToolMessage:
        return ToolMessage(content, tool_call_id=tool_call_id, name="show_query_results", response_metadata={"query_published": published})

    if last_user is None:
        return Command(update={"messages": [reply("没有当前用户轮次，无法发布查询结果。")]})
    current = messages[last_user + 1 :]
    if any(isinstance(message, ToolMessage) and message.response_metadata.get("query_published") for message in current):
        return Command(update={"messages": [reply("本轮已发布最终结果，无需重复展示。")]})
    available = {
        message.artifact["query_id"]: message.artifact
        for message in current
        if isinstance(message, ToolMessage) and isinstance(message.artifact, dict) and message.artifact.get("type") == QUERY_ARTIFACT_TYPE
    }
    if any(query_id not in available for query_id in query_ids):
        return Command(update={"messages": [reply("查询编号无效或不属于本轮。请使用本轮 查询工具 返回的 query_id。")]})
    selected: dict[str, dict[str, Any]] = {}
    for query_id in query_ids:
        artifact = available[query_id]
        key = json.dumps([artifact["source"], {key: value for key, value in artifact["query"].items() if key not in {"page", "length"}}], sort_keys=True, default=str)
        selected[key] = artifact
    displays = [display for artifact in selected.values() for display in artifact["displays"]]
    summary = [{"query_id": artifact["query_id"], "source": artifact["source"], "query": artifact["query"]} for artifact in selected.values()]
    updates: list[Any] = [reply(json.dumps({"selected": summary, "tables_published": len(displays), "instruction": "简要回答即可；零命中不展示空表。"}, ensure_ascii=False), True)]
    if displays:
        updates.append(ActivityMessage(id=f"{tool_call_id}:activity", content=displays))
    return Command(update={"messages": updates})
