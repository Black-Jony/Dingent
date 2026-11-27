from __future__ import annotations

from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pytest_mock import MockerFixture

from dingent.server.api.dependencies import get_current_workspace_allow_guest
from dingent.server.api.routers.frontend.gwh import router


@pytest.fixture
def gwh_client(mocker: MockerFixture):
    app = FastAPI()
    app.include_router(router, prefix="/{workspace_slug}")
    app.dependency_overrides[get_current_workspace_allow_guest] = lambda: SimpleNamespace(id="workspace")
    upstream = mocker.MagicMock()
    upstream.status = 200
    link = "<a href='https://example.org/file'>DNA</a>"
    upstream.json = mocker.AsyncMock(return_value={"totalHits": 11, "length": 10, "page": 2, "data": [{"title": "second", "attrs": {"download": link}}]})
    session = mocker.MagicMock()
    session.get.return_value.__aenter__.return_value = upstream
    mocker.patch("dingent.server.api.routers.frontend.gwh.aiohttp.ClientSession").return_value.__aenter__.return_value = session
    with TestClient(app) as client:
        yield client, session, upstream


def test_pagination_preserves_filters_and_links(gwh_client) -> None:
    client, session, _ = gwh_client
    response = client.post(
        "/lab/gwh/query", json={"species": "Animals", "has_annotation": "Yes", "page": 2, "length": 10, "sort_by": "attrs.accession.keyword", "sort_order": "DESC"}
    )
    assert response.status_code == 200
    assert response.json()["page"] == 2
    assert response.json()["data"][0]["attrs"]["download"].startswith("<a href=")
    params = session.get.call_args.kwargs["params"]
    assert params["species"] == "Animals"
    assert params["has_annotation"] == "Yes"
    assert params["exclude_unreleased"] == "true"
    assert params["sort_order"] == "DESC"


@pytest.mark.parametrize(
    "args", [{"page": 0}, {"species": "Unknown"}, {"url": "https://example.org"}, {"release_date_from": "2026-02-30"}, {"genome_size_from": 10, "genome_size_to": 1}]
)
def test_invalid_queries_do_not_reach_upstream(gwh_client, args: dict) -> None:
    client, session, _ = gwh_client
    assert client.post("/lab/gwh/query", json=args).status_code == 422
    session.get.assert_not_called()


def test_upstream_timeout_and_invalid_page(gwh_client) -> None:
    client, session, upstream = gwh_client
    upstream.json.return_value = {"totalHits": 1, "data": ["bad"]}
    assert client.post("/lab/gwh/query", json={}).status_code == 502
    session.get.side_effect = TimeoutError
    assert client.post("/lab/gwh/query", json={}).status_code == 504
