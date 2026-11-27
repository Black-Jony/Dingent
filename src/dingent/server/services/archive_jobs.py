"""Short-lived disk-backed archive jobs for downloads that outlive an HTTP request."""

from __future__ import annotations

import asyncio
import shutil
from collections.abc import Awaitable, Callable
from contextlib import suppress
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException
from loguru import logger


@dataclass
class ArchiveJob:
    workspace: str
    task: asyncio.Task[None] | None = None
    root: Path | None = None
    archive: Path | None = None
    failed: bool = False


class ArchiveJobs:
    def __init__(self) -> None:
        self._jobs: dict[str, ArchiveJob] = {}

    def start(self, workspace: str, build: Callable[[], Awaitable[tuple[Path, Path]]]) -> str:
        identifier = uuid4().hex
        job = ArchiveJob(workspace=workspace)
        self._jobs[identifier] = job

        async def run() -> None:
            try:
                job.root, job.archive = await build()
            except Exception:
                job.failed = True
                logger.exception("Archive preparation failed: job_id={}", identifier)
            finally:
                asyncio.get_running_loop().call_later(3600, lambda: asyncio.create_task(self.remove(identifier)))

        job.task = asyncio.create_task(run())
        return identifier

    def get(self, identifier: str, workspace: str) -> ArchiveJob:
        job = self._jobs.get(identifier)
        if job is None or job.workspace != workspace:
            raise HTTPException(status_code=404, detail="Download not found or expired")
        return job

    async def remove(self, identifier: str) -> None:
        job = self._jobs.pop(identifier, None)
        if job:
            if job.task and not job.task.done():
                job.task.cancel()
                with suppress(asyncio.CancelledError):
                    await job.task
            if job.root:
                await asyncio.to_thread(shutil.rmtree, job.root, ignore_errors=True)


archive_jobs = ArchiveJobs()
