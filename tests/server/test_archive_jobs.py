import asyncio

import pytest
from fastapi import HTTPException

from dingent.server.services.archive_jobs import ArchiveJobs


@pytest.mark.asyncio
async def test_archive_job_can_be_polled_without_waiting_for_large_downloads_and_is_workspace_scoped(tmp_path) -> None:
    jobs = ArchiveJobs()
    ready = asyncio.Event()
    root = tmp_path / "download"
    root.mkdir()
    archive = root / "data.zip"

    async def build():
        await ready.wait()
        archive.write_bytes(b"zip")
        return root, archive

    identifier = jobs.start("workspace", build)
    job = jobs.get(identifier, "workspace")
    assert job.archive is None
    with pytest.raises(HTTPException) as error:
        jobs.get(identifier, "another-workspace")
    assert error.value.status_code == 404
    ready.set()
    await job.task
    assert job.archive == archive
    await jobs.remove(identifier)
    assert not root.exists()
    with pytest.raises(HTTPException):
        jobs.get(identifier, "workspace")


@pytest.mark.asyncio
async def test_failed_jobs_report_failure_and_removed_pending_jobs_are_cancelled() -> None:
    jobs = ArchiveJobs()

    async def fail():
        raise OSError("upstream failed")

    identifier = jobs.start("workspace", fail)
    job = jobs.get(identifier, "workspace")
    await job.task
    assert job.failed
    await jobs.remove(identifier)

    closed = asyncio.Event()
    started = asyncio.Event()

    async def pending():
        try:
            started.set()
            await asyncio.Event().wait()
        finally:
            closed.set()

    identifier = jobs.start("workspace", pending)
    await started.wait()
    await jobs.remove(identifier)
    assert closed.is_set()
