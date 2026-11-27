from __future__ import annotations

from datetime import date
from typing import Annotated, Literal

import aiohttp
from fastapi import APIRouter, HTTPException
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StrictInt, ValidationError, model_validator

from dingent.server.api.dependencies import CurrentWorkspaceAllowGuest

ENDPOINT = "https://ngdc.cncb.ac.cn/gwh/gwhSearch/api"
MISSING = "-"
router = APIRouter(prefix="/gwh", tags=["frontend"])

type OrganismGroup = Literal["Bacteria", "Metagenomes", "Viruses", "Animals", "Archaea", "Protists", "Fungi", "Others", "Plants"]
type Source = Literal["NCBI", "Direct submission"]
type GenomeRepresentation = Literal["Full Genome", "Partial Genome"]
type AssemblyLevel = Literal[
    "Draft genome in contig level",
    "Complete genome",
    "Draft genome in scaffold level",
    "Draft genome in chromosome level",
]
type YesNo = Literal["Yes", "No"]


def validate_date(value: str) -> str:
    date.fromisoformat(value)
    return value


type ReleaseDate = Annotated[str, Field(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$", json_schema_extra={"format": "date"}), AfterValidator(validate_date)]


class AssemblyAttrs(BaseModel):
    model_config = ConfigDict(extra="forbid")

    organism: str = Field(description="生物名称，可包含指向生物详情的 HTML 链接。展示时保留链接文字和地址。")
    bioproject: str = Field(description="关联的 BioProject 编号，可包含 HTML 链接。展示时保留链接文字和地址，缺失时为 -。")
    biosample: str = Field(description="关联的 BioSample 编号，可包含 HTML 链接。展示时保留链接文字和地址，缺失时为 -。")
    accession: str = Field(description="组装登录号，可包含指向组装详情的 HTML 链接。展示时保留链接文字和地址。")
    genome_representation: str = Field(description="组装的目标覆盖范围，例如 Full Genome 或 Partial Genome。")
    assembly_level: str = Field(description="组装达到的级别，例如 Complete genome。")
    release_date: str = Field(description="记录的发布日期，通常为 YYYY-MM-DD。")
    download: str = Field(description="上游返回的下载信息，完整保留所有文件类型及其 HTML 链接。上游无文件项时返回 -。")
    view: str = Field(description="在线查看入口，可包含 HTML 链接，无可用入口时为 -。")


class Assembly(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(description="上游返回的组装名称。")
    attrs: AssemblyAttrs


class SearchPage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    totalHits: StrictInt = Field(ge=0, description="当前查询条件下所有页的命中总数。")
    length: StrictInt = Field(ge=1, description="每页最多返回的条数，最后一页可能不足。")
    page: StrictInt = Field(ge=1, description="本次响应对应的页码，从 1 开始。")
    data: list[Assembly] = Field(description="当前页的组装记录，无匹配时为空数组。")


def project_page(payload: object) -> SearchPage:
    if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
        raise ValueError("GWH 返回了无法识别的结果页。")

    data: list[Assembly] = []
    try:
        for item in payload["data"]:
            if not isinstance(item, dict) or not isinstance(item.get("attrs"), dict):
                raise ValueError("GWH 返回了无法识别的组装记录。")
            attrs = item["attrs"]
            values = {key: value if isinstance(value := attrs.get(key), str) and value.strip() else MISSING for key in AssemblyAttrs.model_fields}
            data.append(Assembly.model_validate({"title": item.get("title"), "attrs": values}))
        return SearchPage.model_validate({key: payload.get(key) for key in ("totalHits", "length", "page")} | {"data": data})
    except ValidationError as error:
        raise ValueError("GWH 返回的分页或记录字段格式异常。") from error


class GwhQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query_box: str | None = Field(default=None, min_length=1)
    species: OrganismGroup | None = None
    source: Source | None = None
    genome_representation: GenomeRepresentation | None = None
    assembly_level: AssemblyLevel | None = None
    scientific_name: str | None = Field(default=None, min_length=1)
    bioproject: str | None = Field(default=None, min_length=1)
    has_annotation: YesNo | None = None
    has_reannotation: YesNo | None = None
    exclude_unreleased: bool = True
    release_date_from: ReleaseDate | None = None
    release_date_to: ReleaseDate | None = None
    genome_size_from: int | None = Field(default=None, ge=1)
    genome_size_to: int | None = Field(default=None, ge=1)
    page: int = Field(default=1, ge=1)
    length: int = Field(default=10, ge=1)
    sort_by: Literal["attrs.accession.keyword"] | None = None
    sort_order: Literal["ASC", "DESC"] | None = None

    @model_validator(mode="after")
    def validate_ranges(self) -> GwhQuery:
        if self.release_date_from and self.release_date_to and self.release_date_from > self.release_date_to:
            raise ValueError("Invalid date range")
        if self.genome_size_from is not None and self.genome_size_to is not None and self.genome_size_from > self.genome_size_to:
            raise ValueError("Invalid genome size range")
        if (self.sort_by is None) != (self.sort_order is None):
            raise ValueError("Provide both sort_by and sort_order")
        return self


@router.post("/query", response_model=SearchPage)
async def query_gwh(query: GwhQuery, _workspace: CurrentWorkspaceAllowGuest) -> SearchPage:
    values = query.model_dump(exclude_none=True)
    params = {key: str(value).lower() if isinstance(value, bool) else value.strip() if isinstance(value, str) else value for key, value in values.items()}
    params = {key: value for key, value in params.items() if value != ""}
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20), headers={"Accept": "application/json", "X-Requested-With": "XMLHttpRequest"}) as session:
            async with session.get(ENDPOINT, params=params, allow_redirects=False) as response:
                if response.status != 200:
                    raise HTTPException(status_code=502, detail=f"GWH HTTP {response.status}")
                payload = await response.json()
        return project_page(payload)
    except TimeoutError as error:
        raise HTTPException(status_code=504, detail="GWH request timed out") from error
    except (aiohttp.ClientError, ValueError) as error:
        raise HTTPException(status_code=502, detail="Invalid GWH response or request failed") from error
