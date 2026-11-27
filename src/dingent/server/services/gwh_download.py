"""Download the actual files advertised by GWH and build a disk-backed archive."""

from __future__ import annotations

import asyncio
import re
import shutil
import ssl
import tempfile
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit
from zipfile import ZIP_STORED, ZipFile

import aiohttp
import truststore
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field


def safe_name(value: str, fallback: str) -> str:
    value = re.sub(r'[\x00-\x1f<>:"/\\|?*]', "_", value).strip(" .")[:180]
    if not value or value.upper().split(".")[0] in {"CON", "PRN", "AUX", "NUL", *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}:
        return fallback
    return value


def valid_file_url(value: str) -> str:
    url = urlsplit(value)
    if (
        url.scheme != "https"
        or url.hostname != "download.cncb.ac.cn"
        or url.port not in (None, 443)
        or url.username
        or url.password
        or not url.path.startswith(("/assembly/", "/gwh/"))
        or any(part in {".", ".."} for part in unquote(url.path).split("/"))
        or any(char in value for char in "\r\n\x00\\")
    ):
        raise ValueError("Unsupported GWH download URL")
    return value


class DownloadLinks(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.urls: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() == "a":
            href = dict(attrs).get("href")
            if href and href not in self.urls:
                self.urls.append(valid_file_url(href))


class DownloadAssembly(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=2000)
    download: str = Field(max_length=100000)


class GwhDownloadRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    assemblies: list[DownloadAssembly] = Field(min_length=1, max_length=100000)


async def build_archive(request: GwhDownloadRequest) -> tuple[Path, Path]:
    # Validate all URLs before opening any upstream connection.
    records: list[tuple[str, list[str]]] = []
    names: set[str] = set()
    for index, item in enumerate(request.assemblies, 1):
        parser = DownloadLinks()
        try:
            parser.feed(item.download)
        except ValueError as error:
            raise HTTPException(status_code=422, detail="Invalid GWH download link") from error
        name = safe_name(unescape(re.sub("<[^>]+>", "", item.title)), f"assembly_{index}")
        unique = name
        count = 2
        while unique.casefold() in names:
            unique = f"{name}_{count}"
            count += 1
        names.add(unique.casefold())
        records.append((unique, parser.urls))
    if not any(urls for _, urls in records):
        raise HTTPException(status_code=422, detail="Selected assemblies have no download links")

    root = Path(tempfile.mkdtemp(prefix="gwh-download-"))
    files = root / "gwh"
    files.mkdir()
    failed: list[str] = []
    semaphore = asyncio.Semaphore(4)
    try:
        connector = aiohttp.TCPConnector(ssl=truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT))
        async with aiohttp.ClientSession(connector=connector, auto_decompress=False, timeout=aiohttp.ClientTimeout(total=1800, sock_read=120)) as client:

            async def download_record(name: str, urls: list[str]) -> None:
                async with semaphore:
                    directory = files / name
                    directory.mkdir()
                    complete = bool(urls)
                    used: set[str] = set()
                    for index, url in enumerate(urls, 1):
                        filename = safe_name(unquote(urlsplit(url).path.rsplit("/", 1)[-1]), f"file_{index}")
                        while filename.casefold() in used:
                            filename = f"{index}_{filename}"
                        used.add(filename.casefold())
                        target = directory / filename
                        try:
                            # Never follow an upstream redirect to an unvalidated destination.
                            async with client.get(url, allow_redirects=False) as response:
                                if response.status != 200:
                                    raise ValueError("File unavailable")
                                with target.open("wb") as output:
                                    async for chunk in response.content.iter_chunked(1024 * 1024):
                                        await asyncio.to_thread(output.write, chunk)
                            if target.stat().st_size == 0:
                                raise ValueError("Empty file")
                        except (aiohttp.ClientError, OSError, ValueError, TimeoutError):
                            target.unlink(missing_ok=True)
                            complete = False
                    if not complete:
                        failed.append(name)

            # Keep at most four records in flight without creating 100,000 tasks.
            for start in range(0, len(records), 4):
                await asyncio.gather(*(download_record(name, urls) for name, urls in records[start : start + 4]))

        if failed:
            (files / "failed_assemblies.txt").write_text("\n".join(failed), encoding="utf-8")
        archive = root / "gwh.zip"

        def pack() -> None:
            with ZipFile(archive, "w", compression=ZIP_STORED, allowZip64=True) as output:
                for path in files.rglob("*"):
                    output.write(path, path.relative_to(root))

        await asyncio.to_thread(pack)
        return root, archive
    except BaseException:
        shutil.rmtree(root, ignore_errors=True)
        raise
