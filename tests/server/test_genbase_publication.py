from langchain_core.messages import ToolMessage
from pytest_mock import MockerFixture

from dingent.server.copilot.agents import DingLangGraphAGUIAgent


def test_legacy_query_tool_output_cannot_emit_an_early_table(mocker: MockerFixture) -> None:
    agent = DingLangGraphAGUIAgent(name="test", graph=mocker.MagicMock())
    agent.active_run = {"id": "run_1", "mode": "start"}
    output = ToolMessage(
        content="473",
        tool_call_id="count",
        artifact={"structured_content": {"display": [{"type": "table", "title": "GenBase", "columns": ["accession"], "rows": [["A.1"]]}]}},
    )
    event = {"event": "on_tool_end", "name": "plugin_search_genbase", "data": {"output": output, "input": {}}}
    assert agent._emit_tool_output_activity_snapshot_events(event) == []
