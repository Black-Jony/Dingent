from __future__ import annotations

import base64
import binascii
import io
import ssl
from typing import Any, Literal
from urllib.parse import quote
from zipfile import BadZipFile, ZipFile

import aiohttp
import truststore
from fastapi import APIRouter, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from dingent.server.api.dependencies import CurrentWorkspaceAllowGuest

ENDPOINT = "https://ngdc.cncb.ac.cn/genbase/search/advanced/query"
router = APIRouter(prefix="/genbase", tags=["frontend"])


class GenBaseDownload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    filelocs: list[str] = Field(min_length=1)
    filetype: Literal["gb", "fasta"] = "gb"
    db_type: Literal["Nucleotide", "Protein"]
    mode: Literal["single", "merged"] = "single"

    @field_validator("filelocs")
    @classmethod
    def validate_filelocs(cls, values: list[str]) -> list[str]:
        if any(not value.strip() or any(character in value for character in "\r\n\x00") for value in values):
            raise ValueError("filelocs must contain nonempty file locations")
        return list(dict.fromkeys(values))


@router.post("/download")
async def download_genbase(download: GenBaseDownload, _workspace: CurrentWorkspaceAllowGuest) -> Response:
    endpoint = {"single": "restzipfile", "merged": "restcatfilezip"}[download.mode]
    form = [("acclist[]", fileloc) for fileloc in download.filelocs]
    form.extend([("filetype", download.filetype), ("dbType", download.db_type)])
    headers = {"Accept": "application/json", "X-Requested-With": "XMLHttpRequest", "Referer": "https://ngdc.cncb.ac.cn/genbase/search/advanced/detail"}
    try:
        connector = aiohttp.TCPConnector(ssl=truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT))
        async with aiohttp.ClientSession(headers=headers, connector=connector, timeout=aiohttp.ClientTimeout(total=180)) as client:
            async with client.post(f"https://ngdc.cncb.ac.cn/genbase/search/{endpoint}", data=form, allow_redirects=False) as response:
                if response.status != 200:
                    raise HTTPException(status_code=502, detail=f"GenBase HTTP {response.status}")
                payload = await response.json()
    except aiohttp.ClientConnectorCertificateError as error:
        raise HTTPException(status_code=502, detail="GenBase TLS certificate verification failed; check system trust and proxy certificates") from error
    except TimeoutError as error:
        raise HTTPException(status_code=504, detail="GenBase download timed out") from error
    except (aiohttp.ClientError, ValueError) as error:
        raise HTTPException(status_code=502, detail="GenBase download request failed") from error
    if not isinstance(payload, dict) or not isinstance(payload.get("file"), str):
        raise HTTPException(status_code=502, detail="GenBase did not return a download file")
    try:
        content = base64.b64decode(payload["file"], validate=True)
        with ZipFile(io.BytesIO(content)) as archive:
            if not archive.infolist():
                raise HTTPException(status_code=502, detail="GenBase returned an empty archive")
    except (binascii.Error, ValueError, BadZipFile) as error:
        raise HTTPException(status_code=502, detail="GenBase returned an invalid archive") from error
    filename = f"genbase-{download.filetype}-{download.mode}.zip"
    return Response(content, media_type="application/zip", headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(filename)}", "Cache-Control": "no-store"})


class GenBaseQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    term: str = Field(default="", max_length=120000)
    filters: dict[str, str | int] = Field(default_factory=dict)
    data_type: Literal["Nucleotide", "Protein"]
    page: int = Field(default=1, ge=1)
    length: int = Field(default=10, ge=1, le=100)
    sort_rule: Literal["asc", "desc"] = "desc"

    @field_validator("term")
    @classmethod
    def nonempty_term(cls, value: str) -> str:
        if value and not value.strip():
            raise ValueError("term cannot be blank")
        return value

    @field_validator("filters")
    @classmethod
    def allowed_filters(cls, values: dict[str, str | int]) -> dict[str, str | int]:
        if values.keys() - {"speciesName", "dataSource", "moleculeTypeName", "seqLength1", "seqLength2", "updateDate1", "updateDate2"}:
            raise ValueError("Unsupported GenBase filter")
        if any(value == "" for value in values.values()):
            raise ValueError("Filters must be nonempty")
        return values

    @model_validator(mode="after")
    def require_query(self) -> GenBaseQuery:
        if not self.term and not self.filters:
            raise ValueError("Provide term or filters")
        return self


@router.post("/query")
async def query_genbase(query: GenBaseQuery, _workspace: CurrentWorkspaceAllowGuest) -> dict[str, Any]:
    """Fetch a public result page within an accessible workspace, without running an agent."""
    params = {
        "term": query.term,
        "dataTypeName": query.data_type,
        "page": query.page,
        "length": query.length,
        "searchType": 2,
        "sortField": "date",
        "sortRule": query.sort_rule,
        **dict.fromkeys(["seqLength1", "seqLength2", "updateDate1", "updateDate2", "speciesName", "moleculeTypeName", "dataSource"], ""),
        **query.filters,
    }
    headers = {"Accept": "application/json", "X-Requested-With": "XMLHttpRequest", "Referer": "https://ngdc.cncb.ac.cn/genbase/search/advanced/detail"}
    try:
        connector = aiohttp.TCPConnector(ssl=truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT))
        async with aiohttp.ClientSession(headers=headers, connector=connector, timeout=aiohttp.ClientTimeout(total=45)) as client:
            async with client.get(ENDPOINT, params=params, allow_redirects=False) as response:
                if response.status != 200:
                    raise HTTPException(status_code=502, detail=f"GenBase HTTP {response.status}")
                payload = await response.json()
    except aiohttp.ClientConnectorCertificateError as error:
        raise HTTPException(status_code=502, detail="GenBase TLS certificate verification failed; check system trust and proxy certificates") from error
    except TimeoutError as error:
        raise HTTPException(status_code=504, detail="GenBase request timed out") from error
    except (aiohttp.ClientError, ValueError) as error:
        raise HTTPException(status_code=502, detail="GenBase request failed") from error
    items = payload.get("data") if isinstance(payload, dict) else None
    total = payload.get("totalHits") if isinstance(payload, dict) else None
    if not isinstance(items, list) or any(not isinstance(item, dict) for item in items) or type(total) is not int or total < 0:
        raise HTTPException(status_code=502, detail="Invalid GenBase response")
    return {
        "source": "GenBase",
        "term": query.term,
        "filters": query.filters,
        "data_type": query.data_type,
        "page": query.page,
        "page_size": query.length,
        "total": total,
        "has_next": query.page * query.length < total,
        "items": items,
    }
