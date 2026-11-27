from dingent.engine.agents.simple_agent import mcp_artifact_to_agui_display


def test_genbase_display_preserves_page_and_query_instead_of_building_generic_buttons() -> None:
    display = {"type": "genbase-search", "result": {"page": 1, "has_next": False, "items": []}, "sort_rule": "asc"}
    assert mcp_artifact_to_agui_display("search_genbase", {}, "call", [display]) == [display]
