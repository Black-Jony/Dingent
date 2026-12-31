from __future__ import annotations

import json
from collections import Counter
from typing import Annotated, Any
from uuid import uuid4

from langchain_core.messages import HumanMessage, ToolMessage
from langchain_core.tools import InjectedToolCallId, tool
from langgraph.prebuilt import InjectedState
from langgraph.types import Command
from pydantic import Field

from dingent.engine.agents.ewas import ewas_summary
from dingent.engine.agents.messages import ActivityMessage

QUERY_ARTIFACT_TYPE = "query-result"
QUERY_INSTRUCTION = (
    "此工具结果仅供分析，不自动展示。统计数量、只要数字、内部排查时直接用命中数或数据摘要回答，不调用展示工具。"
    "普通查询数据或要求查看数据列表时，在查询结束后调用 show_query_results，传入符合用户条件的 query_id。"
    "零命中时简要说明结果，不展示空表，不自行放宽条件。不得将排查结果作为原条件的命中结果。"
    "数据表由展示工具生成，不要在回答正文重复生成 Markdown 数据表。"
)
AUTOMATIC_QUERY_INSTRUCTION = (
    "Dingent 会在正文结束后自动展示这次查询的列表，无需调用 show_query_results，也不要在正文重复整张表。"
    "只问数量时直接回答命中总数。普通查询用一两句概括 first_page_summaries 中的第一页重点，并明确观察范围。"
    "零命中时说明原条件下没有结果。不要把首页统计推广到全部命中，也不要把排查结果当作原条件的命中。"
)


def _category_counts(records: list[dict[str, Any]], field: str) -> dict[str, int]:
    values = (" ".join(value.split())[:120] for record in records if isinstance(value := record.get(field), str))
    return dict(Counter(value for value in values if value not in {"", "-", "—"}).most_common(3))


def _sequence_length(value: object) -> int | None:
    if type(value) is int:
        return value if value > 0 else None
    if isinstance(value, str) and value.strip().isdecimal():
        try:
            length = int(value)
        except ValueError:
            return None
        return length if length > 0 else None
    return None


def _first_page_summary(display: dict[str, Any]) -> dict[str, Any] | None:
    result = display.get("result")
    if not isinstance(result, dict) or result.get("page") != 1:
        return None

    if display.get("type") == "ewas-search" and result.get("offset") == 0 and isinstance(rows := result.get("rows"), list):
        return ewas_summary(rows)

    if display.get("type") == "genbase-search" and isinstance(items := result.get("items"), list) and items:
        records = [item for item in items if isinstance(item, dict)]
        summary = {
            "data_type": result.get("data_type"),
            "total_hits": result.get("total"),
            "record_count": len(items),
            "molecule_types": _category_counts(records, "moltype"),
            "data_sources": _category_counts(records, "dataSource"),
            "geolocations": _category_counts(records, "geolocation"),
        }
        lengths = [length for record in records if (length := _sequence_length(record.get("length"))) is not None]
        if lengths:
            summary["sequence_length"] = {"min": min(lengths), "max": max(lengths), "records_with_length": len(lengths)}
        return summary

    if display.get("type") == "gwh-search" and isinstance(items := result.get("data"), list) and items:
        attributes = [attrs for item in items if isinstance(item, dict) and isinstance(attrs := item.get("attrs"), dict)]
        return {
            "total_hits": result.get("totalHits"),
            "record_count": len(items),
            "assembly_levels": _category_counts(attributes, "assembly_level"),
            "genome_representations": _category_counts(attributes, "genome_representation"),
        }
    return None


def _first_page_summaries(artifact: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        {"query_id": artifact["query_id"], "source": artifact["source"], **first_page}
        for display in artifact["displays"]
        if (first_page := _first_page_summary(display)) is not None
    ]


def make_query_artifact(
    *, source: str, query: dict[str, Any], data: Any, summary: dict[str, Any], displays: list[dict[str, Any]], query_id: str | None = None, auto_publish: bool = False
) -> tuple[dict[str, Any], str]:
    query_id = query_id or str(uuid4())
    artifact = {"type": QUERY_ARTIFACT_TYPE, "query_id": query_id, "source": source, "query": query, "result": data, "displays": displays}
    model_summary = {**summary, "query_id": query_id, "source": source, "display_instruction": QUERY_INSTRUCTION}
    if auto_publish:
        artifact["auto_publish"] = True
        model_summary["display_instruction"] = AUTOMATIC_QUERY_INSTRUCTION
        model_summary["first_page_summaries"] = _first_page_summaries(artifact)
    return artifact, json.dumps(model_summary, ensure_ascii=False, default=str)


@tool(
    description=(
        "展示本轮工具查询的最终数据列表。用于普通查询数据、查看或列出数据、选择下载记录。"
        "GenBase 和 GWH 查询结果会自动展示，不要通过本工具重复发布。"
        "用户问有多少条、统计数量、只要数字或只要文字说明时禁止调用；查询工具的摘要已足够回答。"
        "在所有检索结束后调用一次，query_ids 只能选本轮查询工具返回且满足用户原条件的 query_id。"
        "不要发布诊断、试探或未经用户同意放宽条件后的查询。多个列表仅用于用户明确要求的多组结果。"
        "后端负责查找、校验和生成展示数据，不能自行构造记录；空结果不生成表格。"
        "普通查询时在最终答复中简述工具返回的每组首页重点。"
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
    manual_selection = [artifact for artifact in selected.values() if not artifact.get("auto_publish")]
    displays = [display for artifact in manual_selection for display in artifact["displays"]]
    summary = [{"query_id": artifact["query_id"], "source": artifact["source"], "query": artifact["query"]} for artifact in selected.values()]
    answer_context = {
        "selected": summary,
        "tables_published": len(displays),
        "already_published": [artifact["query_id"] for artifact in available.values() if artifact.get("auto_publish") and artifact["query_id"] in query_ids],
        "first_page_summaries": [first_page for artifact in selected.values() for first_page in _first_page_summaries(artifact)],
        "instruction": (
            "普通查询请简要报告每组的命中总数，并根据 first_page_summaries 用一两句概括该组第一页的重点。"
            "明确这些观察仅限第一页。分类仅列出现次数最多的已知值，长度范围仅基于长度已知的记录。"
            "用户明确限定输出时按其要求回答。不要重复整张表，不要把首页统计推广到全部命中。找不到首页摘要时不要自行补充。"
        ),
    }
    updates: list[Any] = [reply(json.dumps(answer_context, ensure_ascii=False), bool(manual_selection))]
    if displays:
        updates.append(ActivityMessage(id=f"{tool_call_id}:activity", content=displays))
    return Command(update={"messages": updates})
