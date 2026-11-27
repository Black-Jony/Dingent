from __future__ import annotations

import base64
import io
from types import SimpleNamespace
from zipfile import ZipFile

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pytest_mock import MockerFixture

from dingent.server.api.dependencies import get_current_workspace_allow_guest
from dingent.server.api.routers.frontend.genbase import router


@pytest.fixture
def download_client(mocker: MockerFixture):
    archive = io.BytesIO()
    with ZipFile(archive, "w") as zipper:
        zipper.writestr("sequence.fasta", ">example\nACTG\n")
    content = archive.getvalue()
    response = mocker.MagicMock(status=200)
    response.json = mocker.AsyncMock(return_value={"file": base64.b64encode(content).decode(), "filename": "download.zip"})
    session = mocker.MagicMock()
    session.post.return_value.__aenter__.return_value = response
    session_type = mocker.patch("dingent.server.api.routers.frontend.genbase.aiohttp.ClientSession")
    session_type.return_value.__aenter__.return_value = session
    app = FastAPI()
    app.include_router(router, prefix="/{workspace_slug}")
    app.dependency_overrides[get_current_workspace_allow_guest] = lambda: SimpleNamespace(id="workspace")
    with TestClient(app) as client:
        yield client, app, session, response, content


@pytest.mark.parametrize("mode,endpoint", [("single", "restzipfile"), ("merged", "restcatfilezip")])
@pytest.mark.parametrize("filetype", ["gb", "fasta"])
@pytest.mark.parametrize("db_type", ["Protein", "Nucleotide"])
def test_download_posts_repeated_filelocs_and_returns_zip(download_client, mode: str, endpoint: str, filetype: str, db_type: str) -> None:
    client, _, session, _, content = download_client
    response = client.post("/lab/genbase/download", json={"filelocs": ["/a.gbf", "/b.gbf"], "filetype": filetype, "db_type": db_type, "mode": mode})
    assert response.status_code == 200
    assert response.content == content
    assert response.headers["content-type"] == "application/zip"
    assert f"genbase-{filetype}-{mode}.zip" in response.headers["content-disposition"]
    assert session.post.call_args.args[0] == f"https://ngdc.cncb.ac.cn/genbase/search/{endpoint}"
    assert session.post.call_args.kwargs["data"] == [("acclist[]", "/a.gbf"), ("acclist[]", "/b.gbf"), ("filetype", filetype), ("dbType", db_type)]


@pytest.mark.parametrize("change", [{"filelocs": []}, {"filelocs": [" "]}, {"filelocs": ["a\nb"]}, {"filetype": "GBFF"}, {"mode": "all"}, {"db_type": "DNA"}])
def test_invalid_download_inputs_are_rejected(download_client, change: dict) -> None:
    client, _, session, _, _ = download_client
    assert client.post("/lab/genbase/download", json={"filelocs": ["/a.gbf"], "db_type": "Protein", **change}).status_code == 422
    session.post.assert_not_called()


def test_download_defaults_and_duplicate_files(download_client) -> None:
    client, _, session, _, _ = download_client
    assert client.post("/lab/genbase/download", json={"filelocs": ["/a.gbf", "/a.gbf"], "db_type": "Protein"}).status_code == 200
    assert session.post.call_args.kwargs["data"] == [("acclist[]", "/a.gbf"), ("filetype", "gb"), ("dbType", "Protein")]


@pytest.mark.parametrize("payload", [{}, {"file": "invalid"}, {"file": "bm90IGEgemlw"}, {"file": None}])
def test_invalid_upstream_archive_is_rejected(download_client, payload: dict) -> None:
    client, _, _, upstream, _ = download_client
    upstream.json.return_value = payload
    assert client.post("/lab/genbase/download", json={"filelocs": ["/a.gbf"], "db_type": "Protein"}).status_code == 502


def test_download_timeout_is_reported(download_client) -> None:
    client, _, session, _, _ = download_client
    session.post.side_effect = TimeoutError
    assert client.post("/lab/genbase/download", json={"filelocs": ["/a.gbf"], "db_type": "Protein"}).status_code == 504


def test_download_requires_workspace_access(download_client) -> None:
    client, app, session, _, _ = download_client

    def deny_access() -> None:
        raise HTTPException(status_code=403, detail="Forbidden")

    app.dependency_overrides[get_current_workspace_allow_guest] = deny_access
    assert client.post("/lab/genbase/download", json={"filelocs": ["/a.gbf"], "db_type": "Protein"}).status_code == 403
    session.post.assert_not_called()
