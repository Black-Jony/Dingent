from __future__ import annotations

import shutil
import time
from types import SimpleNamespace
from zipfile import ZipFile

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pytest_mock import MockerFixture

from dingent.server.api.dependencies import get_current_workspace_allow_guest
from dingent.server.api.routers.frontend.gwh_download import router
from dingent.server.services.gwh_download import GwhDownloadRequest, build_archive, valid_file_url

BASE = "https://download.cncb.ac.cn/assembly/example/"


def record(title: str, filenames: list[str]) -> dict[str, str]:
    return {"title": title, "download": " | ".join(f"<a href='{BASE}{name}'>{name}</a>" for name in filenames)}


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/a",
        "https://download.cncb.ac.cn.evil.org/assembly/a",
        "https://evil.org/a",
        "https://user@download.cncb.ac.cn/assembly/a",
        BASE + "%2e%2e/a",
        "https://download.cncb.ac.cn:8443/assembly/a",
    ],
)
def test_download_rejects_untrusted_destinations(url: str) -> None:
    with pytest.raises(ValueError):
        valid_file_url(url)


def mock_upstream(mocker: MockerFixture):
    session = mocker.MagicMock()
    calls: list[str] = []

    def get(url, **kwargs):
        assert kwargs["allow_redirects"] is False
        calls.append(url)
        response = mocker.MagicMock()
        response.status = 404 if url.endswith("missing.gz") else 200

        async def chunks(_size):
            yield b"gzip-file-bytes"

        response.content.iter_chunked = chunks
        manager = mocker.MagicMock()
        manager.__aenter__.return_value = response
        return manager

    session.get.side_effect = get
    mocker.patch("dingent.server.services.gwh_download.aiohttp.ClientSession").return_value.__aenter__.return_value = session
    return calls


@pytest.mark.asyncio
async def test_archive_contains_all_advertised_files_and_safe_distinct_assembly_folders(mocker: MockerFixture) -> None:
    calls = mock_upstream(mocker)
    records = [record("ASM1", ["dna.gz", "gff.gz", "feature.gz", "cds.gz", "protein.gz"]), record("ASM1", ["other.gz"]), record("../unsafe", ["missing.gz"])]
    root, archive = await build_archive(GwhDownloadRequest.model_validate({"assemblies": records}))
    try:
        with ZipFile(archive) as zipped:
            names = zipped.namelist()
            assert "gwh/ASM1/dna.gz" in names
            assert "gwh/ASM1/protein.gz" in names
            assert "gwh/ASM1_2/other.gz" in names
            assert zipped.read("gwh/ASM1/dna.gz") == b"gzip-file-bytes"
            assert not any(".." in name.split("/") for name in names)
            assert not any(name.endswith("missing.gz") for name in names)
            assert zipped.read("gwh/failed_assemblies.txt").decode() == "_unsafe"
        assert len(calls) == 7  # Failed files are attempted once.
    finally:
        shutil.rmtree(root)


def test_endpoint_returns_one_zip_and_removes_temporary_files(mocker: MockerFixture, tmp_path) -> None:
    mock_upstream(mocker)
    root = tmp_path / "download"
    root.mkdir()
    mocker.patch("dingent.server.services.gwh_download.tempfile.mkdtemp", return_value=str(root))
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_current_workspace_allow_guest] = lambda: SimpleNamespace(id="workspace")
    with TestClient(app) as client:
        response = client.post("/gwh/download", json={"assemblies": [record("ASM", ["dna.gz"])]})
        assert response.status_code == 202
        job_id = response.json()["job_id"]
        for _ in range(100):
            status = client.get(f"/gwh/download/{job_id}").json()["status"]
            if status != "preparing":
                break
            time.sleep(0.01)
        assert status == "ready"
        response = client.get(f"/gwh/download/{job_id}/file")
        assert response.status_code == 200
        assert response.headers["content-type"] == "application/zip"
        assert "gwh.zip" in response.headers["content-disposition"]
        assert not root.exists()
        assert client.get(f"/gwh/download/{job_id}").status_code == 404


@pytest.mark.asyncio
async def test_invalid_links_fail_before_any_network_request(mocker: MockerFixture) -> None:
    from fastapi import HTTPException

    session = mocker.patch("dingent.server.services.gwh_download.aiohttp.ClientSession")
    with pytest.raises(HTTPException) as error:
        await build_archive(GwhDownloadRequest.model_validate({"assemblies": [{"title": "bad", "download": "<a href='https://127.0.0.1/secret'>DNA</a>"}]}))
    assert error.value.status_code == 422
    session.assert_not_called()
