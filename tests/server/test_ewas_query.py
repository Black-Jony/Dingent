from __future__ import annotations

from typing import Any

import pytest
from fastapi import HTTPException
from pytest_mock import MockerFixture

from dingent.engine.agents.ewas import DATAHUB
from dingent.server.api.routers.frontend.ewas import EwasQuery, query_ewas


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("tool", "plugin", "filters", "key"),
    [
        (DATAHUB, "Ewas_datahub", {"filters": [{"field": "sex", "val": "male"}], "order": "desc"}, "limit"),
        ("search_ewas_datahub_epic_probes", "Ewas_datahub", {"gene": "RBL2"}, "limit"),
        ("search_ewas_datahub_450k_probes", "Ewas_datahub", {"ageMin": -0.3}, "limit"),
        ("search_ewas_datahub_genes", "Ewas_datahub", {"chr": "16", "posStart": 53468112, "posEnd": 53468112}, "limit"),
        ("ewas_atlas_search_publications", "Ewas_atlas", {"traitList": ["smoking"], "sort": "citation", "order": "desc"}, "limit"),
        ("ewas_atlas_search_methylation_to_trait", "Ewas_atlas", {"outcome": "Crohn's disease (CD)"}, "size"),
    ],
)
async def test_ewas_page_arguments(mocker: MockerFixture, tool: str, plugin: str, filters: dict[str, Any], key: str) -> None:
    session = mocker.Mock()
    session.exec.return_value = [mocker.Mock(tool_configs=[])]
    manager = mocker.Mock()
    runtime = mocker.MagicMock()
    manager.get_or_create_runtime = mocker.AsyncMock(return_value=runtime)
    client = runtime.mcp_client.__aenter__.return_value
    client.call_tool = mocker.AsyncMock(return_value=mocker.Mock(structured_content={"total": 21, "content": [{"id": 21}]}))
    query = EwasQuery(tool=tool, query={**filters, "offset": 0, "size": 200, "limit": 200}, page=3)
    response = await query_ewas(query, mocker.Mock(), session, manager)
    manager.get_or_create_runtime.assert_awaited_once_with(plugin)
    client.call_tool.assert_awaited_once_with(tool, arguments={**filters, "offset": 20, key: 10})
    assert response == {"page": 3, "pageSize": 10, "offset": 20, "total": 21, "rows": [{"id": 21}]}


@pytest.mark.asyncio
@pytest.mark.parametrize(("name", "code"), [("unknown_tool", 422), (DATAHUB, 403)])
async def test_rejects_unknown_or_disabled_tool(mocker: MockerFixture, name: str, code: int) -> None:
    session = mocker.Mock()
    session.exec.return_value = [mocker.Mock(tool_configs=[{"name": name, "enabled": False}])]
    manager = mocker.Mock()
    with pytest.raises(HTTPException) as failure:
        await query_ewas(EwasQuery(tool=name, page=1, query={}), mocker.Mock(), session, manager)
    assert failure.value.status_code == code
    manager.get_or_create_runtime.assert_not_called()
