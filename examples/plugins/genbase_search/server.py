from __future__ import annotations

import json
import ssl
from datetime import date
from typing import Annotated, Any, Literal, Self, get_args
from uuid import uuid4

import aiohttp
import truststore
from fastmcp import FastMCP
from fastmcp.exceptions import ToolError
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

ENDPOINT = "https://ngdc.cncb.ac.cn/genbase/search/advanced/query"

FIELD_REGISTRY = {
    "Accession": "GenBase 收录编号",
    "Primary Accession": "当前使用并推荐用于官方引用的收录编号",
    "BioProject": "关联的 BioProject 研究项目编号",
    "BioSample": "关联的 BioSample 生物样本编号",
    "SubmissionID": "数据提交任务编号，用于按汇交任务查记录",
    "Data Source": "数据来源，例如 GenBank、RefSeq、GenBase",
    "Division": "物种划分，例如 Viral、Bacterial",
    "Organism": "序列来源物种，通常使用学名，例如 Homo sapiens",
    "Primary Organism": "存在多个来源生物时的首要生物",
    "Organism Classify": "物种类别，例如动物、植物",
    "Breed": "品种",
    "Cultivar": "植物栽培品种，例如 Nipponbare",
    "Strain": "菌株、株系或品系名称",
    "Isolate": "分离物名称或编号",
    "Country": "样本来源国家",
    "Gene Name": "基因名称或符号，例如 BRCA1、FLC",
    "Protein Name": "蛋白质名称，例如 actin",
    "Feature Key": "序列特征注释类型，例如 gene、CDS、tRNA",
    "EC/RN Number": "酶委员会 EC 分类编号或 RN 登记号，通常为 CAS 登记号",
    "Substance Name": "化学物质或生物大分子名称",
    "Sequence Length": "序列长度，核酸为碱基数，蛋白为氨基酸残基数",
    "Properties": "分子类型、细胞器等属性",
    "Filter": "按分子类型、关键词等过滤",
    "Keyword": "描述序列特征的关键词",
    "Title": "关联文献标题",
    "Text Word": "跨多个字段检索的复合字段",
    "Author": "关联文献作者姓名",
    "Journal": "关联文献期刊名",
    "Volume": "期刊卷号",
    "Issue": "期刊期号",
    "Page Number": "关联文献页码",
    "PubMed ID": "关联论文的 PubMed 编号",
    "Grant": "科研基金或资助项目编号",
    "Publication Date": "关联文献发布日期",
    "Modification Date": "记录序列最近修改日期",
    "Create Time": "记录创建日期",
}
# One registry supplies both the exposed JSON Schema enum and model-facing help.
FIELD_HELP = "；".join(f"{name}：{description}" for name, description in FIELD_REGISTRY.items())

Species = Literal["Animals", "Plants", "Unknown", "Bacteria", "Fungi", "Viruses", "Protists", "Archaea"]
DataSource = Literal["genbank", "refseq", "genbase", "Nucleotide"]
MoleculeType = Literal["DNA", "mRNA", "RNA", "cRNA", "rRNA", "ss-RNA", "ss-DNA", "ds-RNA", "ms-DNA", "tRNA"]
SequenceLength = Annotated[int, Field(ge=0, strict=True)]
IsoDate = Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$")]


class QueryFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")

    speciesName: Species | None = None
    dataSource: DataSource | None = None
    moleculeTypeName: MoleculeType | None = None
    seqLength1: SequenceLength | None = None
    seqLength2: SequenceLength | None = None
    updateDate1: IsoDate | None = None
    updateDate2: IsoDate | None = None

    @field_validator("updateDate1", "updateDate2")
    @classmethod
    def valid_date(cls, value: str | None) -> str | None:
        if value is not None:
            date.fromisoformat(value)
        return value

    @model_validator(mode="after")
    def ordered_ranges(self) -> Self:
        if self.seqLength1 is not None and self.seqLength2 is not None and self.seqLength1 > self.seqLength2:
            raise ValueError("最小序列长度不能大于最大序列长度。")
        if self.updateDate1 is not None and self.updateDate2 is not None and self.updateDate1 > self.updateDate2:
            raise ValueError("起始修改日期不能晚于末尾修改日期。")
        return self


def prepare_query(conditions: list[SearchCondition], filters: QueryFilters) -> tuple[str, dict[str, str | int]]:
    """Promote conjunctive categorical conditions without changing OR/NOT semantics."""
    values = filters.model_dump(exclude_none=True)
    remaining = []
    for condition in conditions:
        key = {"Data Source": "dataSource", "Organism Classify": "speciesName"}.get(condition.field or "")
        options = {"dataSource": get_args(DataSource), "speciesName": get_args(Species)}.get(key or "", ())
        match = next((value for value in options if value.casefold() == condition.value.casefold()), None)
        if key and match and all(item.operator == "AND" for item in conditions):
            if key in values and values[key] != match:
                raise ToolError(f"{key} 与 conditions 中的条件冲突，请保留准确的用户条件。")
            values[key] = match
        else:
            remaining.append(condition)
    term = build_term(remaining) if remaining else ""
    if not term and not values:
        raise ToolError("至少提供一个检索条件或独立筛选参数。")
    return term, values


class SearchCondition(BaseModel):
    model_config = ConfigDict(extra="forbid")

    field: str | None = Field(
        default=None,
        description="选择支持的字段；无法确定字段时使用 null，按自由文本检索。" + FIELD_HELP,
        json_schema_extra={"enum": [*FIELD_REGISTRY, None]},
    )
    value: str = Field(
        min_length=1,
        max_length=2000,
        description="单个检索条件的值。未匹配到字段的各个条件分别传入 field=null 的项，根据用户语义设置 operator。保留值中的必要空格及 accession 版本号。",
    )
    operator: Literal["AND", "OR", "NOT"] = Field(
        default="AND",
        description="与此前全部条件的连接方式，根据用户语义选择 AND、OR 或 NOT，field=null 时同样适用。未指定时默认 AND；第一项使用 AND。NOT 表示排除。",
    )

    @field_validator("field")
    @classmethod
    def validate_field(cls, value: str | None) -> str | None:
        if value is not None and value not in FIELD_REGISTRY:
            raise ValueError("field 必须使用工具列出的完整字段名；无法匹配时使用 null。")
        return value

    @field_validator("value")
    @classmethod
    def validate_value(cls, value: str) -> str:
        value = value.strip()
        if not value or any(character in value for character in "[]()\r\n\x00"):
            raise ValueError("检索值不能为空，也不能包含方括号、圆括号、换行或空字符。")
        return value


def build_term(conditions: list[SearchCondition]) -> str:
    if not conditions:
        raise ToolError("至少提供一个非空检索条件。")
    if conditions[0].operator != "AND":
        raise ToolError("第一个条件的 operator 必须是 AND。")
    terms = [f"{condition.value}[{condition.field}]" if condition.field else condition.value for condition in conditions]
    term = terms[0]
    for condition, next_term in zip(conditions[1:], terms[1:], strict=True):
        term = f"({term}) {condition.operator} ({next_term})"
    return term


async def fetch_page(params: dict[str, str | int]) -> dict[str, Any]:
    headers = {"Accept": "application/json", "X-Requested-With": "XMLHttpRequest", "Referer": "https://ngdc.cncb.ac.cn/genbase/search/advanced/detail"}
    try:
        connector = aiohttp.TCPConnector(ssl=truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT))
        async with aiohttp.ClientSession(headers=headers, connector=connector, timeout=aiohttp.ClientTimeout(total=45)) as session:
            async with session.get(ENDPOINT, params=params, allow_redirects=False) as response:
                if response.status != 200:
                    raise ToolError(f"GenBase 查询失败，HTTP {response.status}。请稍后重试。")
                payload = await response.json()
    except aiohttp.ClientConnectorCertificateError as error:
        raise ToolError("GenBase TLS 证书校验失败，请检查系统信任证书及网络代理证书。") from error
    except TimeoutError as error:
        raise ToolError("GenBase 查询超过 45 秒，请稍后重试。") from error
    except (aiohttp.ContentTypeError, ValueError) as error:
        raise ToolError("GenBase 返回了非 JSON 或无效 JSON 响应。") from error
    except aiohttp.ClientError as error:
        raise ToolError(f"GenBase 连接失败（{type(error).__name__}），请检查网络后重试。") from error
    if not isinstance(payload, dict):
        raise ToolError("GenBase 返回了无法识别的响应结构。")
    return payload


def format_result(
    payload: dict[str, Any], term: str, data_type: str, page: int, length: int, sort_rule: str = "desc", filters: dict[str, str | int] | None = None
) -> dict[str, Any]:
    items = payload.get("data")
    total = payload.get("totalHits")
    if not isinstance(items, list) or any(not isinstance(item, dict) for item in items) or type(total) is not int or total < 0:
        raise ToolError("GenBase 返回的 data 或 totalHits 格式异常。")
    data = {
        "source": "GenBase",
        "term": term,
        "filters": filters or {},
        "data_type": data_type,
        "page": page,
        "page_size": length,
        "total": total,
        "has_next": page * length < total,
        "items": items,
    }
    query_id = str(uuid4())
    summary = {key: value for key, value in data.items() if key != "items"}
    summary["query_id"] = query_id
    summary["sort_rule"] = sort_rule
    summary["display_instruction"] = (
        "此工具只检索，不生成表格。统计数量或只要数字时直接用 total 回答，不调用展示工具。"
        "仅当用户要求查看数据列表时，查询结束后调用 show_query_results，指定本轮最终查询的 query_id。"
        "零命中时说明本次条件下未查到结果，并提出可选调整，不要自行删除或放宽条件继续查询。"
        "不要把排查或放宽条件后的结果当作原查询的命中，也不要根据一页样本断言全库不存在某类数据。翻页由前端完成。"
    )
    return {"model_text": json.dumps(summary, ensure_ascii=False), "data": data, "query_id": query_id}


def create_server() -> FastMCP:
    server = FastMCP("GenBase")

    @server.tool(
        name="search_genbase",
        description=(
            "优先用 speciesName、dataSource、moleculeTypeName、seqLength1、seqLength2、updateDate1、updateDate2 匹配用户条件。"
            "这些参数是全局 AND 筛选；已表达的条件不得在 conditions/term 重复。仅剩余条件或枚举无法匹配的值才放入 conditions。"
            "所有条件都能由独立参数表达时省略 conditions，不要构造重复 term。具体物种学名使用 Organism，speciesName 是生物类别。"
            "长度范围如10-1000用 seqLength1=10、seqLength2=1000，单边范围只传一端；修改日期范围用 updateDate1/updateDate2。"
            "跨类别的 OR 或 NOT 不能拆成全局 AND 参数，应保留 conditions 的布尔语义。"
            "查询 GenBase 核酸或蛋白序列。根据用户语义选择字段并提取值；无法确定字段时使用 field=null 的自由文本。"
            "一般的核酸/DNA/RNA 序列请求使用本工具，不扩展为 GWH 组装查询。只有用户明确要组装或指定 GWH 时才调用组装工具。"
            "只返回查询数据与 query_id，不展示表格。问数量、多少条、只要数字时根据 total 直接回答。"
            "用户需要查看数据列表时，所有检索结束后调用 show_query_results 发布选中的最终 query_id；不要展示排查过程的查询。"
            "条件按列表顺序逐项括号嵌套，从左到右组合；复杂分组需分次查询。翻页保持原条件，仅修改 page。"
            "完整的新问题只使用本次明确条件；用户明确承接上一轮时才继承历史条件。"
            "零命中属于正常结果，不是工具错误；说明结果并给出调整建议，不得未经用户要求放宽物种、来源或属性继续查询。"
            "只可在保持所有筛选含义不变时修正参数格式，避免重复查询；不得用放宽条件后的命中替代原查询结果。"
            "工具固定 searchType=2。字段说明：" + FIELD_HELP
        ),
        annotations={"readOnlyHint": True, "destructiveHint": False, "openWorldHint": True},
    )
    async def search_genbase(
        data_type: Literal["Nucleotide", "Protein"],
        conditions: Annotated[list[SearchCondition] | None, Field(max_length=50, description="独立筛选参数不能表达的剩余条件，全部由参数表达时省略。")] = None,
        page: Annotated[int, Field(ge=1)] = 1,
        length: Annotated[int, Field(ge=1, le=100)] = 10,
        sort_rule: Literal["asc", "desc"] = "desc",
        speciesName: Annotated[
            Species | None,
            Field(description="生物类别：Animals 动物、Plants 植物、Unknown 未知、Bacteria 细菌、Fungi 真菌、Viruses 病毒、Protists 原生生物、Archaea 古菌。具体学名用 Organism。"),
        ] = None,
        dataSource: Annotated[
            DataSource | None,
            Field(
                description="数据来源：genbank 国际核苷酸序列数据库合作组织、refseq 参考序列数据库、"
                "genbase 国家基因组科学数据中心核酸序列数据库、Nucleotide 核酸序列。匹配不到枚举时才用 conditions 的 Data Source。"
            ),
        ] = None,
        moleculeTypeName: Annotated[
            MoleculeType | None,
            Field(
                description="分子类型：DNA 脱氧核糖核酸、mRNA 信使RNA、RNA 核糖核酸、cRNA 互补RNA、rRNA 核糖体RNA、"
                "ss-RNA 单链RNA、ss-DNA 单链DNA、ds-RNA 双链RNA、ms-DNA 混合链DNA、tRNA 转运RNA。"
            ),
        ] = None,
        seqLength1: Annotated[SequenceLength | None, Field(description="最小序列长度；10-1000的范围传10，只有上限时省略。")] = None,
        seqLength2: Annotated[SequenceLength | None, Field(description="最大序列长度；10-1000的范围传1000，只有下限时省略。")] = None,
        updateDate1: Annotated[IsoDate | None, Field(description="起始修改日期 YYYY-MM-DD；只有截止日期时省略。")] = None,
        updateDate2: Annotated[IsoDate | None, Field(description="末尾修改日期 YYYY-MM-DD；只有起始日期时省略。")] = None,
    ) -> dict[str, Any]:
        filters = QueryFilters(
            speciesName=speciesName,
            dataSource=dataSource,
            moleculeTypeName=moleculeTypeName,
            seqLength1=seqLength1,
            seqLength2=seqLength2,
            updateDate1=updateDate1,
            updateDate2=updateDate2,
        )
        term, filter_values = prepare_query(conditions or [], filters)
        params: dict[str, str | int] = {
            "term": term,
            "page": page,
            "length": length,
            "seqLength1": "",
            "seqLength2": "",
            "sortField": "date",
            "sortRule": sort_rule,
            "updateDate1": "",
            "updateDate2": "",
            "speciesName": "",
            "moleculeTypeName": "",
            "dataTypeName": data_type,
            "dataSource": "",
            "searchType": 2,
            **filter_values,
        }
        payload = await fetch_page(params)
        return format_result(payload, term, data_type, page, length, sort_rule, filter_values)

    return server
