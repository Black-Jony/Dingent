from pathlib import Path
from types import SimpleNamespace
from typing import cast
from uuid import uuid4

import pytest
from langchain_core.tools import StructuredTool
from pydantic import ValidationError
from pytest_mock import MockerFixture

from dingent.core.assistants.assistant import AssistantRuntime
from dingent.core.plugins.plugin import PluginRuntime
from dingent.core.plugins.schemas import PluginManifest


def test_translation_plugin_enables_one_call_per_turn() -> None:
    manifest = PluginManifest.from_toml(Path("examples/plugins/ngdc-input-translation/plugin.toml"))
    assert manifest.tool_call_limits == {"translate_to_english": 1}


@pytest.mark.parametrize("limit", [0, -1])
def test_plugin_rejects_nonpositive_limits(limit: int) -> None:
    with pytest.raises(ValidationError):
        PluginManifest.model_validate(
            {"id": "test", "display_name": "Test", "description": "Test", "server": {"command": "uv", "args": []}, "tool_call_limits": {"translate": limit}}
        )


@pytest.mark.asyncio
async def test_loader_attaches_limits_without_changing_other_tool_definitions(mocker: MockerFixture) -> None:
    async def query(text: str) -> str:
        return text

    translation = StructuredTool.from_function(coroutine=query, name="translate", description="Translate", metadata={"existing": True})
    search = StructuredTool.from_function(coroutine=query, name="search", description="Search")
    client = mocker.MagicMock()
    client.__aenter__ = mocker.AsyncMock(return_value=client)
    client.__aexit__ = mocker.AsyncMock(return_value=False)
    manifest = PluginManifest.model_validate(
        {"id": "example", "display_name": "Example", "description": "Example", "server": {"command": "uv", "args": []}, "tool_call_limits": {"translate": 1}}
    )
    plugin = cast(PluginRuntime, SimpleNamespace(id="example", manifest=manifest, mcp_client=client))
    mocker.patch("dingent.core.assistants.assistant.load_mcp_tools", new=mocker.AsyncMock(return_value=[translation, search]))
    runtime = AssistantRuntime(uuid4(), "assistant", mocker.Mock(), "", {"example": plugin}, {})
    async with runtime.load_tools() as tools:
        assert tools[0].tool.metadata == {"existing": True, "dingent_auto_table": True, "dingent_max_calls_per_turn": 1, "dingent_call_limit_key": "example:translate"}
        assert tools[1].tool.metadata == {"dingent_auto_table": True}
        assert tools[0].tool.description == "Translate"
        assert set(tools[0].tool.get_input_schema().model_fields) == {"text"}
