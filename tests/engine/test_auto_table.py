from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast
from uuid import uuid4

import pytest
from langchain.agents.middleware.types import ToolCallRequest
from langchain_core.messages import ToolMessage
from langchain_core.tools import StructuredTool
from langgraph.types import Command
from pytest_mock import MockerFixture

from dingent.core.assistants.assistant import AssistantRuntime
from dingent.core.plugins.plugin import PluginRuntime
from dingent.core.plugins.schemas import PluginManifest
from dingent.engine.agents.simple_agent import DingMiddleware

TIME_DATA = {"timezone": "Asia/Shanghai", "datetime": "2026-11-02T13:38:50+08:00", "day_of_week": "Monday", "is_dst": False}


@pytest.mark.parametrize("setting,expected", [("", True), ("auto_table = false\n", False), ("auto_table = true\n", True)])
def test_manifest_reads_auto_table(tmp_path: Path, setting: str, expected: bool) -> None:
    manifest_path = tmp_path / "plugin.toml"
    manifest_path.write_text(
        '[plugin]\nid="time"\ndisplay_name="Time"\ndescription="Time tools"\n' + setting + '[plugin.server]\ntransport="stdio"\ncommand="uv"\nargs=["run", "mcp-server-time"]\n',
        encoding="utf-8",
    )

    assert PluginManifest.from_toml(manifest_path).auto_table is expected


@pytest.mark.asyncio
@pytest.mark.parametrize("auto_table", [False, True])
async def test_tool_loading_passes_display_policy_as_internal_metadata(mocker: MockerFixture, auto_table: bool) -> None:
    async def current_time(timezone: str) -> str:
        return timezone

    tool = StructuredTool.from_function(coroutine=current_time, name="get_current_time", description="Get time", metadata={"existing": "value"})
    client = mocker.MagicMock()
    client.__aenter__ = mocker.AsyncMock(return_value=client)
    client.__aexit__ = mocker.AsyncMock(return_value=False)
    manifest = PluginManifest.model_validate({"id": "time", "display_name": "Time", "description": "Time", "auto_table": auto_table, "server": {"command": "uv", "args": []}})
    plugin = cast(PluginRuntime, SimpleNamespace(id="time", manifest=manifest, mcp_client=client))
    mocker.patch("dingent.core.assistants.assistant.load_mcp_tools", new=mocker.AsyncMock(return_value=[tool]))
    runtime = AssistantRuntime(uuid4(), "assistant", mocker.Mock(), "", {"time": plugin}, {})

    async with runtime.load_tools() as tools:
        loaded_tool = tools[0].tool
        assert loaded_tool.metadata == {"existing": "value", "dingent_auto_table": auto_table}
        assert set(loaded_tool.get_input_schema().model_fields) == {"timezone"}


@pytest.mark.asyncio
@pytest.mark.parametrize("metadata,expected_activity", [(None, True), ({}, True), ({"dingent_auto_table": True}, True), ({"dingent_auto_table": False}, False)])
@pytest.mark.parametrize("json_text", [False, True])
async def test_plain_json_display_policy(mocker: MockerFixture, metadata: dict[str, Any] | None, expected_activity: bool, json_text: bool) -> None:
    request = cast(ToolCallRequest, SimpleNamespace(tool_call={"id": "time-call", "args": {}}, tool=SimpleNamespace(name="get_current_time", metadata=metadata)))
    result = ToolMessage(
        content=json.dumps(TIME_DATA) if json_text else "Tool executed",
        tool_call_id="time-call",
        artifact=None if json_text else {"structured_content": TIME_DATA},
    )
    handler = mocker.AsyncMock(return_value=result)

    command = await DingMiddleware().awrap_tool_call(request, handler)

    assert isinstance(command, Command)
    assert isinstance(command.update, dict)
    messages = command.update["messages"]
    assert len(messages) == 1
    assert isinstance(messages[0], ToolMessage)
    assert messages[0].tool_call_id == "time-call"
    for key, value in TIME_DATA.items():
        assert f"{key}: {value}" in messages[0].content
    assert bool(messages[0].artifact) is expected_activity
    if expected_activity:
        assert messages[0].artifact["type"] == "query-result"


@pytest.mark.asyncio
@pytest.mark.parametrize("display", [[{"type": "markdown", "content": "Explicit report"}], [{"type": "table", "columns": ["day"], "rows": [["Monday"]]}]])
async def test_auto_table_false_preserves_explicit_display(mocker: MockerFixture, display: list[dict[str, Any]]) -> None:
    request = cast(
        ToolCallRequest,
        SimpleNamespace(tool_call={"id": "report-call", "args": {}}, tool=SimpleNamespace(name="report", metadata={"dingent_auto_table": False})),
    )
    result = ToolMessage(content="Report", tool_call_id="report-call", artifact={"structured_content": {"model_text": "Report summary", "display": display}})

    command = await DingMiddleware().awrap_tool_call(request, mocker.AsyncMock(return_value=result))

    assert isinstance(command, Command)
    assert isinstance(command.update, dict)
    messages = command.update["messages"]
    assert json.loads(messages[0].content)["summary"] == "Report summary"
    assert len(messages) == 1
    rendered = json.dumps(messages[0].artifact["displays"])
    assert "Explicit report" in rendered if display[0]["type"] == "markdown" else "Monday" in rendered
    assert messages[0].artifact["type"] == "query-result"
