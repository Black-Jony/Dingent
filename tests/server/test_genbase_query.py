from __future__ import annotations

from types import SimpleNamespace

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pytest_mock import MockerFixture

from dingent.server.api.dependencies import get_current_workspace_allow_guest
from dingent.server.api.routers.frontend.genbase import router


@pytest.fixture
def genbase_client(mocker: MockerFixture):
    app = FastAPI()
    app.include_router(router, prefix="/{workspace_slug}")
    app.dependency_overrides[get_current_workspace_allow_guest] = lambda: SimpleNamespace(id="workspace")
    response = mocker.MagicMock()
    response.status = 200
    response.json = mocker.AsyncMock(return_value={"totalHits": 11, "data": [{"accession": "last.1"}]})
    session = mocker.MagicMock()
    session.get.return_value.__aenter__.return_value = response
    session_type = mocker.patch("dingent.server.api.routers.frontend.genbase.aiohttp.ClientSession")
    session_type.return_value.__aenter__.return_value = session
    with TestClient(app) as client:
        yield client, app, session, response


def test_page_query_preserves_filters_and_returns_last_page(genbase_client) -> None:
    client, _, session, _ = genbase_client
    response = client.post("/lab/genbase/query", json={"term": "(human[Organism]) NOT (cancer)", "data_type": "Protein", "page": 2, "length": 10, "sort_rule": "asc"})
    assert response.status_code == 200
    assert response.json()["page"] == 2
    assert response.json()["has_next"] is False
    assert response.json()["items"] == [{"accession": "last.1"}]
    params = session.get.call_args.kwargs["params"]
    assert params["term"] == "(human[Organism]) NOT (cancer)"
    assert params["dataTypeName"] == "Protein"
    assert params["searchType"] == 2
    assert params["sortRule"] == "asc"


@pytest.mark.parametrize("change", [{"term": " "}, {"page": 0}, {"length": 101}, {"data_type": "DNA"}, {"url": "http://other"}])
def test_page_query_validates_arguments(genbase_client, change: dict) -> None:
    client, _, session, _ = genbase_client
    response = client.post("/lab/genbase/query", json={"term": "gene", "data_type": "Nucleotide", **change})
    assert response.status_code == 422
    session.get.assert_not_called()


def test_page_query_enforces_workspace_access(genbase_client) -> None:
    client, app, session, _ = genbase_client

    def deny_access():
        raise HTTPException(status_code=403, detail="Workspace access denied")

    app.dependency_overrides[get_current_workspace_allow_guest] = deny_access
    assert client.post("/lab/genbase/query", json={"term": "gene", "data_type": "Nucleotide"}).status_code == 403
    session.get.assert_not_called()


@pytest.mark.parametrize("status", [429, 500])
def test_upstream_http_errors_are_reported(genbase_client, status: int) -> None:
    client, _, _, upstream = genbase_client
    upstream.status = status
    assert client.post("/lab/genbase/query", json={"term": "gene", "data_type": "Nucleotide"}).status_code == 502


def test_upstream_timeout_is_reported(genbase_client) -> None:
    client, _, session, _ = genbase_client
    session.get.side_effect = TimeoutError
    assert client.post("/lab/genbase/query", json={"term": "gene", "data_type": "Nucleotide"}).status_code == 504


def test_upstream_malformed_data_is_reported(genbase_client) -> None:
    client, _, _, upstream = genbase_client
    upstream.json.return_value = {"totalHits": 1, "data": ["bad"]}
    assert client.post("/lab/genbase/query", json={"term": "gene", "data_type": "Nucleotide"}).status_code == 502


def test_filter_only_pagination_keeps_all_seven_parameters(genbase_client) -> None:
    client, _, session, _ = genbase_client
    filters = {
        "speciesName": "Animals",
        "dataSource": "genbase",
        "moleculeTypeName": "DNA",
        "seqLength1": 10,
        "seqLength2": 1000,
        "updateDate1": "2024-01-01",
        "updateDate2": "2025-01-01",
    }
    response = client.post("/lab/genbase/query", json={"term": "", "data_type": "Nucleotide", "filters": filters, "page": 2})
    assert response.status_code == 200
    assert response.json()["filters"] == filters
    assert all(session.get.call_args.kwargs["params"][key] == value for key, value in filters.items())
    session.get.reset_mock()
    assert client.post("/lab/genbase/query", json={"data_type": "Nucleotide", "filters": {"url": "https://other"}}).status_code == 422
    session.get.assert_not_called()
