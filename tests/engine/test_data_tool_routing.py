from typing import Any

import pytest
from langchain_core.tools import StructuredTool
from pytest_mock import MockerFixture

from dingent.engine.agents.data_tool_routing import DATA_TOOL_ROUTING, configure_data_tools
from dingent.engine.agents.simple_agent import build_simple_react_agent


def tool(name: str) -> StructuredTool:
    def query() -> str:
        """Query data."""
        return "data"

    return StructuredTool.from_function(query, name=name)


@pytest.mark.parametrize("name", ["plugin_search_genbase", "plugin_search_gwh_assemblies", "future_plugin_search", "clock"])
def test_routing_preserves_plugin_definitions_for_any_tool(name: str) -> None:
    tools = [tool(name)]
    original = tools[0].model_dump()
    configured, prompt = configure_data_tools(tools, "Answer in Chinese.")

    assert prompt == f"Answer in Chinese.\n\n{DATA_TOOL_ROUTING}"
    assert configured is tools
    assert configured[0] is tools[0]
    assert configured[0].model_dump() == original


@pytest.mark.parametrize("prompt", [None, "", "Existing rules"])
def test_agents_without_tools_keep_their_prompt(prompt: str | None) -> None:
    assert configure_data_tools([], prompt) == ([], prompt)


def test_ewas_only_uses_specialized_rules_once() -> None:
    tools = [tool("ewas_find_cpg_probes_by_trait"), tool("search_ewas_datahub_samples")]
    configured, prompt = configure_data_tools(tools, "科研助手")
    assert prompt and prompt.startswith("科研助手")
    assert DATA_TOOL_ROUTING not in prompt
    assert prompt.count("first_page_summaries") == 1
    assert configure_data_tools(configured, prompt)[1] == prompt
    assert DATA_TOOL_ROUTING in (configure_data_tools([*tools, tool("other")], None)[1] or "")


def test_routing_configuration_is_idempotent() -> None:
    tools = [tool("future_plugin_search")]
    configured, prompt = configure_data_tools(tools, None)
    assert prompt == DATA_TOOL_ROUTING
    assert configure_data_tools(configured, prompt) == (configured, prompt)


def test_graph_build_uses_plugin_definitions_and_shared_routing_prompt(mocker: MockerFixture) -> None:
    create = mocker.patch("dingent.engine.agents.simple_agent.create_agent")
    tools = [tool("future_plugin_search")]
    build_simple_react_agent("data_agent", mocker.Mock(), tools, "Existing rules")
    args: dict[str, Any] = create.call_args.kwargs
    assert args["system_prompt"] == f"Existing rules\n\n{DATA_TOOL_ROUTING}"
    assert args["tools"][0] is tools[0]
    assert args["tools"][-1].name == "show_query_results"
    assert len(tools) == 1
