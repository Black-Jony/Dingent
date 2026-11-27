from __future__ import annotations

import httpx
import pytest
from fastmcp import Client
from fastmcp.exceptions import ToolError
from pytest_mock import MockerFixture

from examples.plugins.ewas_atlas.server import ASSOCIATIONS_URL, PAGE_SIZE, TRAIT_TOOL_SPEC, create_server

TRAIT = "acute respiratory distress syndrome (ARDS)"
TOOL_NAME = "ewas_find_cpg_probes_by_trait"


@pytest.mark.asyncio
async def test_tool_publishes_schema_and_preserves_upstream_count(mocker: MockerFixture) -> None:
    payload = {"total": 4, "content": [{"probeId": "cg08719289", "associatedTrait": [[TRAIT, 1]]}]}

    def respond(request: httpx.Request) -> httpx.Response:
        assert request.method == "GET"
        assert str(request.url.copy_with(query=None)) == ASSOCIATIONS_URL
        assert request.url.params.get_list("traitList") == [TRAIT, ""]
        assert request.url.params["ontology"] == ""
        assert request.url.params["offset"] == "0"
        assert request.url.params["limit"] == str(PAGE_SIZE)
        return httpx.Response(200, json=payload)

    upstream = httpx.AsyncClient(transport=httpx.MockTransport(respond))
    mocker.patch("examples.plugins.ewas_atlas.server.httpx.AsyncClient", return_value=upstream)
    async with Client(create_server()) as client:
        (tool,) = await client.list_tools()
        assert tool.name == TOOL_NAME
        assert tool.inputSchema == TRAIT_TOOL_SPEC["inputSchema"]
        assert tool.outputSchema == TRAIT_TOOL_SPEC["outputSchema"]
        result = await client.call_tool(TOOL_NAME, {"traitList": f" {TRAIT} "})
        assert result.structured_content == payload


@pytest.mark.asyncio
@pytest.mark.parametrize("arguments", [{"traitList": "   "}, {"traitList": TRAIT, "limit": 1}])
async def test_invalid_arguments_are_rejected_before_http(mocker: MockerFixture, arguments: dict[str, str | int]) -> None:
    upstream = mocker.patch("examples.plugins.ewas_atlas.server.httpx.AsyncClient")
    async with Client(create_server()) as client:
        with pytest.raises(ToolError, match="validation error"):
            await client.call_tool(TOOL_NAME, arguments)
    upstream.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("response", "error"),
    [
        (httpx.Response(503), "HTTP 503"),
        (httpx.Response(200, text="<html>error</html>"), "不符合"),
        (httpx.Response(200, json={"total": 1, "content": [{"probeId": "cg08719289", "associatedTrait": [[TRAIT]]}]}), "不符合"),
    ],
)
async def test_upstream_errors_do_not_look_like_empty_results(mocker: MockerFixture, response: httpx.Response, error: str) -> None:
    upstream = httpx.AsyncClient(transport=httpx.MockTransport(lambda _request: response))
    mocker.patch("examples.plugins.ewas_atlas.server.httpx.AsyncClient", return_value=upstream)
    async with Client(create_server()) as client:
        with pytest.raises(ToolError, match=error):
            await client.call_tool(TOOL_NAME, {"traitList": TRAIT})
