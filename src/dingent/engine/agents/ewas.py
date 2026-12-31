from __future__ import annotations

import json
import re
from typing import Any

from langchain_core.messages import AnyMessage, HumanMessage, ToolMessage
from langchain_core.tools import BaseTool

PAGE_SIZE = 10
MAX_CALLS_PER_TOOL = 2
MAX_CALLS_PER_TURN = 4
DATAHUB = "search_ewas_datahub_samples"
DATAHUB_TOOLS = {
    DATAHUB: "EWAS DataHub · Samples",
    "search_ewas_datahub_epic_probes": "EWAS DataHub · EPIC 1.0 Probes",
    "search_ewas_datahub_450k_probes": "EWAS DataHub · 450K Probes",
    "search_ewas_datahub_genes": "EWAS DataHub · Genes",
}
PROBES = "ewas_find_cpg_probes_by_trait"
TRAIT_DISEASE = "ewas_atlas_search_trait_to_disease"

# Only these read-only searches may be replayed by the pagination endpoint.
EWAS_TOOLS = {
    **DATAHUB_TOOLS,
    PROBES: "EWAS Atlas · Probes",
    TRAIT_DISEASE: "EWAS Atlas · Trait / Disease (MR)",
    "ewas_atlas_search_traits": "EWAS Atlas · Traits",
    "ewas_atlas_search_genes": "EWAS Atlas · Genes",
    "ewas_atlas_search_studies": "EWAS Atlas · Studies",
    "ewas_atlas_search_publications": "EWAS Atlas · Publications",
    "ewas_atlas_search_expression_to_trait": "EWAS Atlas · Expression → Trait (MR)",
    "ewas_atlas_search_methylation_to_expression": "EWAS Atlas · Methylation → Expression (MR)",
    "ewas_atlas_search_methylation_to_trait": "EWAS Atlas · Methylation → Trait (MR)",
    "ewas_atlas_search_trait_to_methylation": "EWAS Atlas · Trait → Methylation (MR)",
    "ewas_atlas_search_mr_source_publications": "EWAS Atlas · MR Publications",
}

LIMIT_TOOLS = {*DATAHUB_TOOLS, "ewas_atlas_search_traits", "ewas_atlas_search_genes", "ewas_atlas_search_studies", "ewas_atlas_search_publications"}

EWAS_RULES = """按目标对象选工具，关联与 MR 分开，MR 按暴露→结局查询。保留筛选条件，区分精确与模糊命中。默认查一次（offset=0，每页10条），仅按需追加，每轮≤4次、每工具≤2次。
needs_confirmation 列候选待确认，unmatched 说明未匹配，均未查询。原始 p 超出 [0,1] 不作 P 值解释。
先报总命中数，只问数量即止。有 first_page_summaries 时明确写“第一页”，用一两句概括本页差异，不外推。保留来源链接，前端自动分页，不重复列举或翻页。按用户要求分析或比较。"""


def is_simple_lookup(messages: list[AnyMessage]) -> bool:
    question = next((m.content for m in reversed(messages) if isinstance(m, HumanMessage)), None)
    if not isinstance(question, str) or len(question) > 160:
        return False
    if re.search(r"分析|解读|解释|比较|对比|综述|推理|机制|为什么|详细|深入|验证|汇总|结合|分别|总结|思考|analy[sz]|explain|compar|review|reason|why|detail|think", question, re.I):
        return False
    return bool(re.search(r"查|哪些|多少|列出|搜索|检索|有关|相关|find|list|search|which|how many", question, re.I))


def configure_ewas_tool(tool: BaseTool) -> BaseTool:
    """Keep plugin overrides intact and apply defaults only to this graph."""
    metadata = dict(tool.metadata or {})
    metadata["dingent_max_calls_per_turn"] = min(metadata.get("dingent_max_calls_per_turn") or MAX_CALLS_PER_TOOL, MAX_CALLS_PER_TOOL)
    description = tool.description
    if description.startswith(("【关联查询｜", "【MR 因果查询｜", "【MR 因果证据溯源｜")):
        # The common guidance is supplied once in the system prompt.
        description = description.replace("仅查 EWAS 统计关联，不推断因果。按用户要返回的对象选工具，已知条件只用于筛选。", "")
        description = description.replace("查询 MR 因果推断证据，按暴露（潜在原因）→ 结局（可能结果）选择方向。仅问相关性时使用关联查询工具。MR 记录本身不能证明因果。", "")
        head, marker, tail = description.partition("若返回 needs_confirmation")
        if marker and "查询有结果时" in tail and "queried 且 total 为 0" in tail:
            description = head + "查询有结果时" + tail.split("查询有结果时", 1)[1]
    return tool.model_copy(update={"metadata": metadata, "description": description})


def query_signature(name: str, args: dict[str, Any]) -> str:
    # Page size changes do not constitute a new query. Keep explicit offsets,
    # sorting and ordered DataHub filters (AND/OR order is significant).
    filters = {k: v.strip() if isinstance(v, str) else v for k, v in args.items() if v not in (None, "")}
    if not filters.get("offset"):
        filters.pop("offset", None)
        filters.pop("limit", None)
        filters.pop("size", None)
    if filters.get("order") == "asc":
        filters.pop("order")
    if isinstance(filters.get("traitList"), list) and all(isinstance(item, str) for item in filters["traitList"]):
        filters["traitList"] = sorted({item.strip() for item in filters["traitList"]})
    return json.dumps([name, filters], sort_keys=True, ensure_ascii=False)


def ewas_summary(rows: list[dict[str, Any]]) -> dict[str, Any] | None:
    """Bound model context independently of the rows sent to the UI."""
    fields = (
        "trait",
        "type",
        "probeId",
        "geneSymbol",
        "geneName",
        "geneId",
        "chr",
        "pos",
        "posStart",
        "posEnd",
        "cpg",
        "tauHyper",
        "tauHypo",
        "age",
        "sex",
        "raceHyper",
        "raceHypo",
        "betaVar",
        "studyId",
        "reportedTrait",
        "title",
        "pmid",
        "PMID",
        "journal",
        "publicationDate",
        "sample id",
        "project id",
        "tissue",
        "disease",
        "exposure",
        "outcome",
        "gene",
        "mr",
        "beta",
        "p",
        "CI95",
        "associationCount",
        "studyCount",
    )
    examples = []
    for row in rows[:PAGE_SIZE]:
        example = {key: row[key] for key in fields if row.get(key) is not None}
        if "probeId" in row and isinstance(genes := row.get("gene"), list):
            example["gene"] = ", ".join(item[0] for item in genes if isinstance(item, list) and item and isinstance(item[0], str))
        if "p" in example and not (isinstance(example["p"], int | float) and 0 <= example["p"] <= 1):
            example.pop("p")
        examples.append({key: value[:140] if isinstance(value, str) else value for key, value in example.items() if isinstance(value, str | int | float)})
    return {"record_count": len(examples), "rows": examples} if any(examples) else None


def compact_ewas_history(messages: list[AnyMessage]) -> list[AnyMessage]:
    last_user = next((i for i in range(len(messages) - 1, -1, -1) if isinstance(messages[i], HumanMessage)), 0)
    compact = list(messages)
    for i, msg in enumerate(messages[:last_user]):
        if isinstance(msg, ToolMessage) and isinstance(msg.artifact, dict) and msg.artifact.get("source") in EWAS_TOOLS:
            result = msg.artifact.get("result")
            if isinstance(result, dict) and "total" in result:
                compact[i] = msg.model_copy(update={"content": json.dumps({"source": msg.artifact["source"], "total": result["total"]})})
    return compact


def ewas_display(tool: str, args: dict[str, Any], data: dict[str, Any]) -> dict[str, Any] | None:
    if tool not in EWAS_TOOLS or data.get("status", "queried") != "queried":
        return None
    total, rows = data.get("total"), data.get("content")
    if type(total) is not int or total < 0 or not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows[:PAGE_SIZE]):
        return None
    query = {key: value for key, value in args.items() if key not in {"offset", "size", "limit"}}
    if tool in {PROBES, TRAIT_DISEASE} and data.get("canonical_trait"):
        query["canonical_trait"] = data["canonical_trait"]
    offset = args.get("offset") or 0
    page = offset // PAGE_SIZE + 1
    return {
        "type": "ewas-search",
        "title": EWAS_TOOLS[tool],
        "tool": tool,
        "query": query,
        "result": {"total": total, "page": page, "pageSize": PAGE_SIZE, "rows": rows[:PAGE_SIZE], "offset": offset},
    }
