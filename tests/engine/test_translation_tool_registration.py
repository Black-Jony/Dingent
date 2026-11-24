from contextlib import asynccontextmanager
from types import SimpleNamespace
from typing import Any

import pytest
from langchain_core.tools import StructuredTool
from pytest_mock import MockerFixture

from dingent.core.assistants.schemas import AssistantSpec, PluginSpec
from dingent.engine.factories.swarm import create_assistant_graphs


@pytest.mark.asyncio
async def test_translation_is_registered_as_a_regular_tool(mocker: MockerFixture) -> None:
    async def translate(text: str) -> str:
        return text

    tool = StructuredTool.from_function(coroutine=translate, description="Translate")
    tool.name = "translate_to_english"
    runner = mocker.AsyncMock(return_value="English")
    wrapper = SimpleNamespace(tool=tool, run=runner, plugin_id="ngdc-input-translation")

    @asynccontextmanager
    async def load_tools() -> Any:
        yield [wrapper]

    factory = SimpleNamespace(create_runtime=mocker.AsyncMock(return_value=SimpleNamespace(load_tools=load_tools)))
    config = AssistantSpec(
        name="translator",
        description="Translate",
        plugins=[PluginSpec(plugin_id="ngdc-input-translation", registry_id="ngdc-input-translation", config={}, tool_configs=[])],
    )
    workflow = SimpleNamespace(name="test", assistant_configs={"translator": config}, adjacency_map={})
    build = mocker.patch("dingent.engine.factories.swarm.build_simple_react_agent")
    async with create_assistant_graphs(factory, workflow, mocker.Mock(), mocker.Mock()):
        runner.assert_not_awaited()
        assert build.call_args.kwargs["tools"] == [tool]
        assert "input_middleware" not in build.call_args.kwargs
