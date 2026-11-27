from __future__ import annotations

from langchain_core.tools import BaseTool

DATA_TOOL_ROUTING = """工具选择与查询展示规则：
1. 根据用户当前请求和各工具自身的描述、参数定义选择工具。工具的用途、适用范围和参数含义以插件提供的定义为准。
2. 只调用完成请求所需的工具；多个工具接受相同参数，不代表需要全部调用。不得为了让回答显得全面而额外查询其他数据类型。
3. 遵守用户指定的数据类型、来源和筛选条件。只有用户明确要求跨来源查询、多种数据或比较时才扩展查询范围；无法判断目标时先澄清。
4. 零命中、超时或失败时如实报告，不得自行更换数据类型、来源或放宽条件。内部排查得到的其他数据不能冒充用户请求的结果。
5. 核对结果是否符合查询目标，区分精确匹配和模糊命中；未经验证，不得把模糊检索的总数表述为精确匹配的数量。
6. 查询与展示分开。用户只要数量、数字、摘要或分析结论时，依据工具结果直接回答，不展示数据列表。
   只有用户需要具体记录或数据列表时，才在查询结束后调用 show_query_results，选择符合请求的本轮查询编号。
   不发布临时查询、内部排查或零命中的空表，也不自行编造展示数据。
""".strip()


def configure_data_tools(tools: list[BaseTool], system_prompt: str | None) -> tuple[list[BaseTool], str | None]:
    """Apply shared selection rules while preserving plugin-owned tool definitions."""
    if tools and DATA_TOOL_ROUTING not in (system_prompt or ""):
        system_prompt = f"{system_prompt or ''}\n\n{DATA_TOOL_ROUTING}".strip()
    return tools, system_prompt
