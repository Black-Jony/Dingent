import pytest
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage

from dingent.engine.agents.ewas import DATAHUB, PROBES
from dingent.engine.agents.simple_agent import _with_atlas_attribution

OPENING = "基于ewas atlas整合的文献知识，"


@pytest.mark.parametrize(("name", "expected"), [(PROBES, True), ("ewas_atlas_search_genes", True), (DATAHUB, False), ("lookup", False)])
def test_atlas_attribution_requires_current_turn_tool_result(name: str, expected: bool) -> None:
    system = SystemMessage(content="Original instructions")
    question = HumanMessage(content="查询")
    call = AIMessage(content="", tool_calls=[{"name": name, "args": {}, "id": "first"}])
    result = ToolMessage(content="0", tool_call_id="first")
    assert _with_atlas_attribution(system, [question, call]) is system
    assert _with_atlas_attribution(system, [question, call, result, HumanMessage(content="你好")]) is system
    updated = _with_atlas_attribution(system, [question, call, result, ToolMessage(content="1", name=DATAHUB, tool_call_id="second")])
    assert str(updated.content).count(OPENING) == int(expected)
    assert system.content == "Original instructions"
