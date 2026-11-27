from __future__ import annotations

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from dingent.server.api.dependencies import CurrentWorkspaceAllowGuest
from dingent.server.services.archive_jobs import archive_jobs
from dingent.server.services.gwh_download import GwhDownloadRequest, build_archive

router = APIRouter(prefix="/gwh", tags=["frontend"])


@router.post("/download", status_code=202)
async def download_gwh(download: GwhDownloadRequest, _workspace: CurrentWorkspaceAllowGuest) -> dict[str, str]:
    identifier = archive_jobs.start(str(_workspace.id), lambda: build_archive(download))
    return {"job_id": identifier}


@router.get("/download/{identifier}")
async def download_status(identifier: str, _workspace: CurrentWorkspaceAllowGuest) -> dict[str, str]:
    job = archive_jobs.get(identifier, str(_workspace.id))
    return {"status": "failed" if job.failed else "ready" if job.archive else "preparing"}


@router.get("/download/{identifier}/file")
async def download_file(identifier: str, _workspace: CurrentWorkspaceAllowGuest) -> FileResponse:
    job = archive_jobs.get(identifier, str(_workspace.id))
    if job.archive is None:
        raise HTTPException(status_code=409, detail="Archive not ready")
    return FileResponse(
        job.archive,
        media_type="application/zip",
        filename="gwh.zip",
        headers={"Cache-Control": "no-store"},
        background=BackgroundTask(archive_jobs.remove, identifier),
    )
