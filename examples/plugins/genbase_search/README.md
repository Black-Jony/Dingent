# GenBase 数据查询插件

在 Dingent 插件管理中导入本目录，再为 Assistant 启用 `search_genbase`。
独立启动可在本目录运行 `uv run --locked --no-dev main.py`。

工具通过 `conditions` 接收模型提取的字段和值。字段注册表统一生成模型可见说明、JSON Schema 枚举和后端校验。
`data_type` 必填，选择 `Nucleotide` 或 `Protein`。`searchType` 固定为 `2`，默认按日期倒序，每页 10 条。
分页使用 `page` 和 `length`，后者支持 1–100 条。翻页应保留原始条件和序列类型。

优先使用以下独立筛选参数；只有无法由这些参数表达的剩余条件才放入 `conditions`，生成 `term`。
所有条件都能由参数表达时可以省略 `conditions`，例如来源为 GenBase 的核酸序列只需 `data_type="Nucleotide", dataSource="genbase"`。

| 参数 | 值 |
| --- | --- |
| `speciesName` | `Animals`, `Plants`, `Unknown`, `Bacteria`, `Fungi`, `Viruses`, `Protists`, `Archaea`；这是生物类别，具体物种学名仍用 `Organism` |
| `dataSource` | `genbank`, `refseq`, `genbase`, `Nucleotide` |
| `moleculeTypeName` | `DNA`, `mRNA`, `RNA`, `cRNA`, `rRNA`, `ss-RNA`, `ss-DNA`, `ds-RNA`, `ms-DNA`, `tRNA` |
| `seqLength1`, `seqLength2` | 非负整数，分别表示长度下限与上限；如 10–1000 分别传 `10` 和 `1000` |
| `updateDate1`, `updateDate2` | `YYYY-MM-DD`，分别表示起始和末尾修改日期 |

七个参数均可选。范围可以只提供一端，下限不能大于上限，日期必须为实际存在的日期。
独立参数之间以及与 `term` 之间都是 AND 关系，不要把跨类别的 OR/NOT 条件拆成这些参数。
纯 AND 的 `Data Source` 和 `Organism Classify` 条件若匹配枚举，会自动移到独立参数；重复值合并，冲突值报错。
枚举匹配不到的数据来源继续使用 `conditions` 的 `Data Source` 字段。结果 `data.filters` 保存实际使用的筛选参数，供翻页和下载脚本复用。

```json
{
  "data_type": "Nucleotide",
  "dataSource": "genbase",
  "speciesName": "Animals",
  "seqLength1": 10,
  "seqLength2": 1000,
  "updateDate1": "2024-01-01",
  "updateDate2": "2025-12-31",
  "conditions": [{"field": "Organism", "value": "Homo sapiens"}]
}
```

```json
{
  "conditions": [
    {"field": "Organism", "value": "Arabidopsis thaliana"},
    {"operator": "AND", "field": "Gene Name", "value": "FLC"}
  ],
  "data_type": "Nucleotide",
  "page": 1,
  "length": 10
}
```

条件按列表顺序左结合，每加入一项都给之前的表达式加括号。第一项的连接符使用默认 `AND`，后续支持 `AND`、`OR`、`NOT`。
字段无法识别时，每个检索条件分别传入一项 `field: null`，根据用户语义设置 `operator` 为 `AND`、`OR` 或 `NOT`；未指定时默认 `AND`。
组合时该项直接以 `(检索值)` 加入表达式。例如：

```json
[
  {"field": "Author", "value": "zhangsan"},
  {"field": "Accession", "value": "awarwc"},
  {"field": null, "value": "cancer"}
]
```

生成的 `term` 为 `((zhangsan[Author]) AND (awarwc[Accession])) AND (cancer)`。
将最后一项的 `operator` 设置为 `OR` 或 `NOT` 时，分别生成
`((zhangsan[Author]) AND (awarwc[Accession])) OR (cancer)` 或
`((zhangsan[Author]) AND (awarwc[Accession])) NOT (cancer)`。
存在多个未匹配字段的条件时，继续按各项的 `operator` 逐项连接；单个条件值本身含有必要空格时保留原值。
已识别的其他字段条件继续保留。错误字段名会返回校验错误，供模型修正。
工具目前拒绝值中的方括号、圆括号、换行和空字符，避免未经验证的表达式转义行为。
日期、长度区间和属性值的具体写法需要遵循上游语法；工具仅负责组合，不推测范围语法。

search_genbase 只返回模型摘要 model_text、原始记录和分页信息 data，以及 query_id；不包含 display，不自动发送表格事件。统计数量或只要数字时，模型直接使用 total 回答。
模型摘要省略记录列表。启用该查询工具的 Dingent Agent 会自动注册原生 show_query_results 工具；只有用户需要查看列表时，模型才在检索结束后传入最终 query_ids 发布展示数据。
后端从当前用户轮次的内部 ToolMessage artifact 中读取查询快照，拒绝未知或历史查询编号，合并选中的重复查询，每轮只允许发布一次。零命中不发布空表；排查查询不会自动展示。
前端只渲染后端发布的活动消息，不选择、分组、去重或根据工具返回值补建表格。更新后需重启后端并重新加载 GenBase 插件，使新版工具协议与模型工具列表生效。
表格依次展示 accession、organism、geolocation、isolate、host、length、moltype、dataSource、collectionDate。上游返回的其他字段保留在 `data.items`。
翻页、跳页和每页条数调整直接请求工作区内的 `POST /genbase/query`，后端使用固定的 GenBase 接口查询，保留原始 term、数据类型和排序。
该接口复用工作区访问校验；分页操作直接更新当前表格。第一页和末页分别禁用上一页和下一页，请求失败保留当前记录。
查询超时为 45 秒。公开检索无需配置账户或复制浏览器 Cookie。

表格支持逐行勾选、当前页全选、跨页保留选择和清空选择。缺少 `fileloc` 的记录无法勾选下载。
右上角下载菜单支持 GBFF（`gb`）与 FASTA（`fasta`）格式，下载方式为单个或合并，默认 GBFF、单个。
浏览器通过工作区内的 `POST /genbase/download` 提交选中记录的 `filelocs`、`filetype`、`db_type` 和 `mode`。
后端向官方 `restzipfile`（单个）或 `restcatfilezip`（合并）接口发送表单，每个文件位置使用独立的 `acclist[]` 参数，序列类型映射为 `dbType`。
上游返回 Base64 编码的 ZIP，后端校验并解码后交给浏览器保存。单个模式在 ZIP 内分别存放文件，合并模式包含合并后的文件。

表格上方的 `Download Script` 可预览、复制或下载 Python / curl（Bash）脚本，不依赖勾选记录。
脚本保留该表格的 term、七个独立筛选参数、序列类型和排序，从第 1 页开始每页查询 10 条，最多处理 100,000 条、10,000 页；文件下载请求另计。
每条记录按 accession 创建子目录，分别调用官方 `/api/file/fasta?acc=...` 和 `/api/file/gbf?acc=...` 保存两种格式。
脚本在运行目录创建独立的 `genbase_download_*` 文件夹，并在其旁生成 ZIP，保留原始目录；终端显示进度和最终绝对路径。
文件请求失败不重试，只在 `failed_accessions.txt` 记录编号，继续处理后续记录。查询页失败时无法获知该页编号，因此停止翻页，在 `failed_pages.txt` 记录页码并打包已下载的数据。
Python 文件使用 Python 3 运行；弹框中的 Python 复制命令需要 Bash。curl 脚本需要 Bash 4+、curl、jq 和 zip。
脚本直接访问官方公开接口，遵循运行机器的证书校验；Python 可选安装 truststore 以使用系统证书。
下载进度在同一行刷新，支持颜色的终端显示绿色进度条；结束后输出成功数、失败数、ZIP 绝对路径和包含压缩时间的总耗时。
两种脚本均默认 `MAX_WORKERS = 4`（Bash 写作 `MAX_WORKERS=4`），可修改为其他正整数。分页查询串行，每条 accession 的 FASTA 和 GBF 在同一个任务中依次下载，每页全部任务结束后再查询下一页。
