from __future__ import annotations

from langchain_core.tools import BaseTool

from dingent.engine.agents.ewas import EWAS_RULES, EWAS_TOOLS, configure_ewas_tool

DATA_TOOL_ROUTING = """工具选择与查询展示规则：
1. 根据用户当前请求和各工具自身的描述、参数定义选择工具。工具的用途、适用范围和参数含义以插件提供的定义为准。
2. 只调用完成请求所需的工具；多个工具接受相同参数，不代表需要全部调用。不得为了让回答显得全面而额外查询其他数据类型。
3. 遵守用户指定的数据类型、来源和筛选条件。只有用户明确要求跨来源查询、多种数据或比较时才扩展查询范围；无法判断目标时先澄清。
4. 零命中、超时或失败时如实报告，不得自行更换数据类型、来源或放宽条件。内部排查得到的其他数据不能冒充用户请求的结果。
5. 核对结果是否符合查询目标，区分精确匹配和模糊命中；未经验证，不得把模糊检索的总数表述为精确匹配的数量。
6. search_genbase、search_gwh_assemblies、EWAS Atlas 和 EWAS DataHub 的查询列表由 Dingent 自动在本轮正文后展示，即使用户只问数量。无需调用 show_query_results。
   EWAS 列表支持用户翻页，普通列表查询使用 offset=0 和每页 10 条（工具支持时指定 limit 或 size），不要为展示而连续调用工具翻页。
   只问数量时直接回答命中总数。普通查询有首页摘要时，按每组结果简述第一页的重点，并注明观察范围是第一页。
   其他查询工具仅在用户需要记录列表时调用 show_query_results，选择符合请求的本轮查询编号。不要手动发布内部排查或零命中的结果。
""".strip()


def configure_data_tools(tools: list[BaseTool], system_prompt: str | None) -> tuple[list[BaseTool], str | None]:
    """Apply shared selection rules while preserving plugin-owned tool definitions."""
    if any(tool.name not in EWAS_TOOLS for tool in tools) and DATA_TOOL_ROUTING not in (system_prompt or ""):
        system_prompt = f"{system_prompt or ''}\n\n{DATA_TOOL_ROUTING}".strip()
    if any(tool.name in EWAS_TOOLS for tool in tools):
        tools = [configure_ewas_tool(tool) if tool.name in EWAS_TOOLS else tool for tool in tools]
        if EWAS_RULES not in (system_prompt or ""):
            system_prompt = f"{system_prompt or ''}\n\n{EWAS_RULES}".strip()
    return tools, system_prompt
