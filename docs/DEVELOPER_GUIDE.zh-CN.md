# Dingent 开发入门说明

本文面向准备参与框架源码开发的同学，依据 2026-10-26 本地仓库的代码和配置整理。依赖版本以 `uv.lock`、`ui/bun.lock` 及对应清单为准；本文中的版本约束不代表实际安装版本。旧 README 中的使用说明与当前实现存在差异，相关差异见最后一节。

## 1. 先理解项目做什么

Dingent 是一个带 Web 界面的 LLM Agent 框架，集成聊天、助手管理、工作流编辑、模型配置、MCP 插件和插件市场。后端负责认证、工作区隔离、业务数据、Agent 编排和工具执行；前端负责聊天交互、管理页面和工作流可视化。

需要区分两个开发对象：

- **框架仓库**：当前仓库，主要修改 `src/dingent/` 和 `ui/`。
- **运行数据与插件**：由 `DINGENT_HOME` 或系统用户目录决定，包含数据库、插件、日志和环境配置，不一定在仓库内。

### 核心概念

| 概念 | 含义与定位 |
| --- | --- |
| Workspace | 工作区，承载成员、助手、工作流等业务资源，通过 slug 进入路由 |
| Assistant | 助手配置与运行时，描述提示词、模型、插件工具等 |
| Workflow | 助手节点及连接关系；运行时组装为 LangGraph Swarm |
| Plugin | 可发现的插件目录及 MCP 服务配置，为助手提供工具 |
| Model configuration | 模型供应商、模型名、连接参数等配置 |
| Conversation / thread | 业务会话及执行线程；应同时关注权限和 LangGraph 状态 |
| Checkpoint | LangGraph 执行状态持久化，用于恢复与继续对话 |

## 2. 技术栈

| 层次 | 当前技术 | 用途 |
| --- | --- | --- |
| Python | 支持 `>=3.12,<3.14`，规范目标 3.13 | 后端与 CLI |
| API | FastAPI、Uvicorn、Pydantic Settings | HTTP API、服务启动、环境配置 |
| Agent | LangChain、LangGraph、langgraph-swarm | 模型调用、状态图、多助手协作与交接 |
| 模型适配 | LiteLLM、langchain-litellm | 统一模型供应商接入 |
| 工具接入 | FastMCP（清单固定 `3.0.0b1`）、langchain-mcp-adapters | MCP 服务和工具调用 |
| 流式交互 | CopilotKit、AG-UI、A2UI | Agent 事件、聊天流、结构化 UI 渲染 |
| 数据 | SQLModel、SQLAlchemy、SQLite、Alembic | 业务持久化与迁移 |
| 状态存储 | langgraph-checkpoint-sqlite、aiosqlite | 异步 checkpoint |
| 认证与安全 | python-jose、pwdlib/Argon2、keyring、密码学工具 | JWT、密码哈希和密钥管理；代码还包含 SSO/CAS |
| 运行工具 | Typer、Loguru、aiohttp | CLI、日志、异步 HTTP |
| 前端 | Next.js `^16.4.0`、React `^19.2.3`、TypeScript `5.9.3` | App Router、页面和接口代理 |
| 样式与组件 | Tailwind CSS 4、Radix UI、Lucide | 样式、基础组件、图标 |
| 前端数据 | TanStack Query、Zustand、Axios | 远程查询、客户端状态、HTTP 请求 |
| 编辑与表单 | React Flow（`@xyflow/react`）、React Hook Form、Zod | 工作流画布、表单和校验 |
| 国际化 | next-intl | 文案、语言与方向处理 |
| 测试 | pytest、pytest-asyncio、pytest-mock、Vitest、Playwright | 后端、组件和端到端验证 |
| 工程与发布 | uv、Bun、just、Hatch、PyInstaller、Docker、GitHub Actions | 依赖管理、构建和打包 |

注意：清单声明了 pycasbin 等依赖，但不能仅凭安装依赖认定所有权限检查均由它们完成。当前 API 中工作区成员校验等逻辑直接位于依赖函数和服务层。

## 3. 代码结构与职责

```text
Dingent/
├── src/dingent/
│   ├── cli/                     # Typer 命令、进程管理、运行资源解包
│   ├── core/
│   │   ├── config.py            # Settings 与环境变量
│   │   ├── paths.py             # 数据、配置、缓存、插件路径
│   │   ├── context.py           # 应用上下文
│   │   ├── db/                  # SQLModel 模型、会话、CRUD
│   │   ├── assistants/          # 助手配置、工厂和运行时
│   │   ├── workflows/           # 工作流 schema、预设、图构建
│   │   ├── llms/                # 模型配置服务、解析和统计
│   │   ├── plugins/             # 插件注册、管理、市场与 schema
│   │   ├── security/            # 密钥和权限辅助逻辑
│   │   ├── logs/                # 日志管理
│   │   └── workspaces/          # 工作区相关 schema
│   ├── engine/
│   │   ├── agents/              # Agent 图、状态、消息、工具、回答语言
│   │   └── factories/           # Swarm 组装辅助
│   └── server/
│       ├── main.py             # ASGI 入口
│       ├── app.py              # create_app 与 lifespan
│       ├── api/
│       │   ├── dependencies.py # 认证、数据库、工作区和服务依赖
│       │   └── routers/        # auth、workspaces、dashboard、frontend
│       ├── services/           # 工作区业务、插件同步、CopilotKit、转录
│       ├── auth/               # JWT、SSO/CAS
│       └── copilot/            # LangGraph / AG-UI Agent 适配
├── ui/
│   ├── src/app/                # 页面、layout、Next.js route handlers
│   ├── src/features/           # chat、assistants、workflows、models 等功能
│   ├── src/components/         # 通用组件、UI 基础组件、CopilotKit/A2UI
│   ├── src/services/           # API client 和业务接口
│   ├── src/lib/api/            # 浏览器端与服务器端 API 入口
│   ├── src/store/              # 客户端状态和查询 key
│   ├── src/providers/          # 聊天、布局、主题等上下文
│   ├── src/hooks/              # 通用 hooks
│   ├── src/i18n/               # 国际化配置
│   ├── scripts/i18n.mjs        # 文案同步和检查
│   └── patches/               # 依赖补丁，安装和升级时需要保留
├── tests/                      # 后端测试、测试插件、E2E 启动辅助
├── alembic/                    # 数据库迁移
├── website/                    # 项目文档站
├── examples/                   # 使用示例
├── public-data/                # 仓库内公共数据资源
├── scripts/                    # 工程辅助脚本
├── pyproject.toml / uv.lock    # Python 依赖、工具与打包配置
├── justfile                    # 测试、前端组装、可执行程序构建
├── docker-compose.yml          # 后端/前端容器与数据卷
└── dingent.spec                # PyInstaller 打包入口
```

### 常见需求应该从哪里改

| 需求 | 主要入口 | 关联位置 |
| --- | --- | --- |
| 新增管理 API | `server/api/routers/dashboard/` | `server/services/`、`core/db/crud/`、schema |
| 助手行为与提示词 | `core/assistants/` | `engine/agents/simple_agent.py`、`tools.py` |
| 工作流编排或交接 | `core/workflows/graph_factory.py` | `engine/`、`server/copilot/agents.py` |
| 模型选择与连接参数 | `core/llms/resolver.py` | `core/llms/service.py`、`ui/src/features/models/` |
| MCP 工具与插件加载 | `core/plugins/` | `core/assistants/assistant.py`、测试插件 |
| 聊天消息、工具结果渲染 | `ui/src/features/chat/` | `ui/src/components/Copilot*`、`A2UI/` |
| 工作流编辑器 | `ui/src/features/workflows/` | 工作流 API、schema 与节点/边数据 |
| 登录与工作区权限 | `server/api/dependencies.py` | `server/auth/`、工作区服务、前端 auth |
| 新增数据字段 | `core/db/models.py` | Alembic、请求/响应 schema、前端类型与表单 |

## 4. 关键执行流程

### 服务启动

1. CLI 入口由 `pyproject.toml` 注册为 `dingent.cli:app`，命令实现位于 `cli/cli.py`。
2. `run` 检查 SQLite 数据库；新库创建表并 stamp 到迁移 head，已有库执行迁移后再初始化默认角色。
3. 源码模式通过 Uvicorn 加载 `dingent.server.main:app`，带 `--reload`。
4. FastAPI lifespan 创建应用上下文、日志服务、插件注册表，扫描插件并同步数据库，再创建插件管理器和助手工厂。
5. 启动异步 SQLite checkpointer、GraphFactory 和 CopilotKitSdk，并挂到 `app.state`。
6. 服务结束时关闭 checkpoint 连接和相关异步资源。

直接运行 Uvicorn不会执行 CLI 的建库和迁移步骤；首次启动推荐走 CLI。

### 一次聊天的阅读路径

```text
聊天页面与 ChatProviders / CopilotKitWrapper
  → Next.js chat run/connect route handlers、HTTP 代理
  → FastAPI 工作区路由与 dependencies
  → WorkspaceWorkflowService / CopilotKitSdk
  → ModelResolver + GraphFactory
  → AssistantFactory / AssistantRuntime
  → LangGraph Swarm / Agent / MCP 工具
  → AG-UI 流式事件 → 消息与 A2UI 渲染
```

这是理解职责的简化路径，具体事件转换与缓存行为应结合 `server/copilot/agents.py`、`server/services/copilotkit_service.py` 和对应测试阅读。

`GraphFactory` 校验工作流起始节点，创建子助手图，组装 Swarm，再包装外层状态图并绑定 checkpointer。它用 `AsyncExitStack` 管理工具资源，修改图构建时必须保留异常路径的资源释放。

`ModelResolver` 的配置查找优先级是：**助手 → 工作流 → 工作区默认 → 环境回退**。只有激活的配置参与解析；无配置时构造默认 `ChatLiteLLM`，不意味着运行环境已经具备有效模型凭据。

## 5. 本地源码开发

### 环境准备

- Python 推荐 3.13；使用 uv 管理环境。
- 前端使用 Bun；`packageManager` 声明 `bun@1.2.20`，Node 要求 `>=20.9.0`。
- `justfile` 在 Windows 也指定 `sh -c`，完整构建还依赖 curl、tar、unzip、cp 等工具。Windows 可准备 Git Bash；日常开发可直接执行 uv/Bun 命令。
- 不要用 npm、yarn、pnpm 添加前端依赖。

以下命令在仓库根目录执行，示例采用 PowerShell：

```powershell
uv sync --locked --dev
Set-Location ui
bun install --frozen-lockfile
Set-Location ..
```

`speech` 是可选依赖，开发本地转录功能时再安装：`uv sync --locked --dev --extra speech`。首次同步和插件启动可能需要下载依赖。

### 终端一：启动后端

为开发指定独立数据目录，并在进程启动前设置配置。以下数据目录位于临时目录下；需要长期保留时改成自己的固定绝对路径。

```powershell
$env:DINGENT_HOME = Join-Path $env:TEMP "dingent-dev"
$env:SECRET_KEY = [guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N")
uv run dingent run --dev --no-browser
```

`--dev` 在当前实现中表示只启动后端，由你单独启动前端开发服务器。保留 `SECRET_KEY` 可避免下次启动后已有登录令牌失效；持久配置可放入下文所述的 `.env`。后端默认 `localhost:8000`。

### 终端二：启动前端

```powershell
Set-Location ui
$env:BACKEND_URL = "http://localhost:8000"
bun run dev
```

当前 `ui/next.config.ts` 固定配置 `basePath` 和 `assetPrefix` 为 `/dingent-resource`，因此应访问：

- 前端入口：`http://localhost:3000/dingent-resource`
- 登录页：`http://localhost:3000/dingent-resource/auth/login`
- 工作区聊天：`/dingent-resource/<slug>/chat`
- 工作区概览：`/dingent-resource/<slug>/overview`
- 后端文档：`http://localhost:8000/docs`
- 健康检查：`http://localhost:8000/api/v1/health`

先注册/登录并创建工作区，再配置可用模型、助手和工作流；调用模型前确认对应供应商参数和凭据有效。健康检查通过只代表 API 可用，不代表模型或工具可用。

### 数据和配置在哪里

指定 `DINGENT_HOME` 后，路径如下：

```text
<DINGENT_HOME>/
├── config/.env            # Pydantic Settings 读取的环境配置
├── db/dingent.sqlite      # 默认业务数据库；checkpoint 也使用这个文件
├── plugins/               # 插件目录
├── logs/                  # 日志根目录
└── cache/runtime/         # 打包程序解出的 Node 和前端运行资源
```

不指定时，使用 `platformdirs` 提供的系统用户目录，配置、日志、缓存可能位于不同根目录。`paths` 和 `settings` 都在模块导入时创建，应在启动前设置环境变量；改配置后重启。

| 变量 | 作用与注意事项 |
| --- | --- |
| `DINGENT_HOME` | 运行数据根目录；CLI 也支持 `--data-dir` |
| `SECRET_KEY` | JWT 签名密钥，实际使用时应替换代码中的占位默认值 |
| `DING_MASTER_KEY` | 密钥管理相关配置，细节参见 `core/security/crypto.py` |
| `DATABASE_URL` | SQLModel 引擎配置；当前 CLI 和 checkpoint 仍有固定 SQLite 路径，不可据此认定已支持任意数据库 |
| `LOG_LEVEL` | 后端 Loguru 日志级别，默认 INFO |
| `BACKEND_URL` | Next.js rewrites 的后端地址，开发时优先显式设置 |
| `API_BASE_URL` | 前端服务端 API client 的完整基础地址，优先级高于 `BACKEND_URL` |
| `SSO_*` / `CAS_*` | 单点登录配置，参见 `core/config.py`、`server/auth/` |
| `TRANSCRIPTION_*` | 可选本地语音转录配置，默认关闭 |

根目录 `.env` 不会自动等同于应用的 `config/.env`。Compose 中用于插值的 `.env` 也是另一个配置入口。

## 6. 开发时需要特别注意

### 后端边界

- 路由处理 HTTP 输入输出，服务层处理业务，CRUD 层处理数据访问；新增功能尽量沿用现有分层。
- 工作区业务 API 通常位于 `/api/v1/{workspace_slug}/...`。资源 ID 校验之外，还要验证所属工作区、成员资格和会话归属。
- 游客访问使用专门的工作区依赖，检查 `allow_guest_access` 和访客身份；不要直接去掉登录依赖来支持游客。
- 使用现代类型注解、绝对导入和 Loguru；异步 I/O 优先 `async/await`。已有同步 SQLModel Session，修改时要注意阻塞调用所处的执行上下文。
- `get_db_session` 在成功结束时 commit、异常时 rollback；服务内也可能显式提交，修改事务前先阅读完整调用链。
- 修改数据库字段需同时考虑 Alembic 升级、旧数据、schema、前端表单和返回类型。不要仅靠 `create_all` 升级已有库。
- 模型凭据和工具返回数据不要写入日志或提交仓库；密钥字段名和注释不能证明实际存储已加密，应检查读写路径。
- MCP 工具可能运行独立进程并加载外部依赖；测试时优先 stub/fake，明确是否会访问网络或真实模型。
- 修改消息、状态合并或 handoff 时，关注工具调用配对、历史恢复、流式事件顺序和重复渲染。

### 前端边界

- 区分 Next.js 服务端组件和客户端组件；Cookie、鉴权和 API 地址在两端的处理不同。
- 业务 UI 优先放到 `features/`，共享组件放 `components/`，请求封装放 `services/`，沿用查询 key 和状态管理模式。
- 修改 URL 时检查 basePath、代理、SSR 和流式 route handlers，不能只验证浏览器端普通请求。
- 文案走 next-intl。`bun run build` 先执行 `i18n:check`，新增文案时同步并核验翻译；`i18n:approve` 应在实际审阅后执行。
- `ui/patches/` 含 CopilotKit 补丁，升级依赖时检查补丁能否继续应用，以及聊天行为是否回归。
- 工作流画布的节点、边和起始节点必须与后端 schema/GraphFactory 保持一致。

### 仓库操作

- 先读 `AGENTS.md`，保持改动集中，保留其他人的未提交修改。
- GitNexus 可用时，用 query/context 理解执行流；修改函数、类、方法前执行 upstream impact，报告调用方、受影响流程和风险；HIGH/CRITICAL 风险必须先提示。
- 提交前执行 `gitnexus_detect_changes()` 检查影响范围。若提示索引过期，按仓库要求执行 `npx gitnexus analyze`。这里的 npx 是 GitNexus 工具命令，前端依赖仍使用 Bun。
- 若会话未提供 GitNexus 工具，不应伪称完成影响分析；说明限制，再处理工具接入或遵循维护者明确的替代安排。本文仅新增文档，未修改代码符号。

## 7. 验证、测试与打包

### 提交前检查

```powershell
uv run ruff check .
uv run ruff format --check .
uv run basedpyright
uv run pre-commit run --all-files
uv run pytest tests/server/test_health.py::test_health_check -v
```

Ruff 要求双引号、180 字符行宽，目标 Python 3.13。注意 `docstring-code-line-length = 20` 针对 docstring 内代码格式化，不是要求所有文档每行 20 字符。

当前 `pyproject.toml` 的 dev 依赖未显式列入 ruff、basedpyright，工具环境可能由 Nix 等提供。命令不可用时，先按团队工具环境补齐；不要把“未运行”记录成通过。覆盖率命令 `pytest --cov` 需要 pytest-cov，当前 dev 清单也未显式声明它。

针对修改模块选择测试，而不是只跑健康检查。例如权限修改看 `tests/server/test_auth.py`、`test_workspaces.py`；聊天和交接看 `test_chat_api.py`、`test_copilot_handoff.py`；语言控制看 `test_response_language.py`。

编写异步测试使用 `pytest.mark.asyncio`，mock 优先使用 pytest-mock。测试 fixture 会扫描测试插件，并使用应用 lifespan；部分 engine 测试可能涉及真实模型或工具。测试进程也建议预先指定隔离的 `DINGENT_HOME`，因为数据库配置可能在 fixture 执行前就已导入。

前端有改动时：

```powershell
Set-Location ui
bun run lint
bun run test
bun run build
# 涉及完整用户流程时再运行；先阅读 Playwright 配置与 E2E 启动脚本
bun run test:e2e
```

当前 `.github/workflows/ci.yaml` 会构建前端、同步 Python 依赖并检查 Ruff，但 pytest 步骤被注释。**CI 通过不能代替相关测试通过。**

### 构建命令的区别

| 命令 | 用途 |
| --- | --- |
| `just _build-ui` | 安装前端依赖并执行 Next.js build |
| `just build-ui` | 构建、组装 standalone、下载 Node、裁剪、生成 `build/runtime.tar.gz` |
| `just build-exe` | 按 `dingent.spec` 运行 PyInstaller |
| `just build` | 先打包前端运行时，再构建可执行程序 |
| `just test` | 后端、前端单测及 Playwright 串行运行 |

组装流程会清理 `build/deploy`，只应在确认构建目录中没有需要保留的数据后执行。常规源码开发不需要每次完整打包。

Docker 部署参考 `docker-compose.yml` 和两个 Dockerfile。Compose 强制要求设置 `DINGENT_SECRET_KEY`，再注入后端 `SECRET_KEY`；数据卷是 `./data:/app/data`。使用 `docker compose up -d --build` 前先配置签名密钥，并检查容器间后端地址和前端构建时的 rewrites。

## 8. 常见问题与源码现状

| 现象 | 优先检查 |
| --- | --- |
| 前端根路径 404 | 当前 basePath 为 `/dingent-resource`，访问带前缀地址 |
| 前端能打开但请求失败 | `BACKEND_URL`、SSR API 地址、rewrites、8000 端口与 basePath |
| API 返回 403/404 | 工作区 slug、成员关系、资源所属工作区、游客开关 |
| 后端直启提示表不存在 | Uvicorn 不负责 CLI 建库/迁移，先运行 `dingent run --dev` |
| 找不到插件或数据 | `DINGENT_HOME`、`paths.plugins_dir`，不要只看仓库目录 |
| 找不到 migration script | 从仓库根目录执行 CLI；迁移配置在源码模式依赖当前工作目录 |
| 模型调用失败 | 解析优先级、配置是否激活、provider/model/api_base、凭据和网络 |
| 前端 build 被 i18n 阻止 | 先检查翻译检查输出，再同步和审核文案 |
| CLI 普通 run 找不到前端 | 当前源码运行资源路径与 UI 构建输出不一致，使用双终端开发 |

当前源码中明确存在的差异与限制：

1. README 中的 `dingent dev`、`dingent.toml` 和目录式配置描述不应当作当前源码启动依据；当前 CLI 暴露 `run`、`upgrade-db`、`version` 等命令，开发模式为 `run --dev`。
2. 管理页面当前位于 Next.js 的工作区路由；后端没有在 `create_app` 中挂载 README 所述的 `/admin` 页面。
3. `paths.bundle_dir` 在源码模式返回 `Path(__file__).parents[2]`，实际为 `src/dingent`，其注释却称项目根目录；`AssetManager` 又在其下查找 `frontend/server.js`。因此不要假定普通 `run` 会自动启动 `ui/` 开发服务器。
4. CLI 给前端设置 `DING_BACKEND_URL`，服务端 API client 支持它，但 rewrites 读取的是 `BACKEND_URL`；自定义后端端口时需要核对两个路径。
5. CLI 暴露 `--base-path` 并设置环境变量，但 `next.config.ts` 当前固定写死前缀；不能假定运行时参数能改变已构建前端路径。
6. 虽然有 `DATABASE_URL` 配置，CLI 判库和 checkpoint 使用默认 SQLite 文件，连接事件也执行 SQLite PRAGMA；切换 PostgreSQL/MySQL 需要专门适配和验证。
7. `core/llms/resolver.py` 尝试在导入时连接本地 MLflow（5000 端口）并开启自动追踪；开发依赖含 MLflow。遇到启动延迟或追踪报错时检查该路径，而不是假定 MLflow 是必要的业务服务。

以上是阅读当前源码得到的事实和排查提示，不代表已完成真实启动、打包或跨数据库兼容性验证。

## 9. 建议的上手顺序

1. 阅读 `AGENTS.md`、本说明和 `pyproject.toml`，安装依赖，以双终端方式运行项目。
2. 走完注册、工作区、模型、助手、工作流、聊天流程，理解这些对象的关系。
3. 阅读 `server/app.py`、`server/api/dependencies.py`，理解生命周期与权限入口。
4. 选一个小功能，沿“页面 → services → 路由 → 业务服务 → CRUD/model”阅读，而不是一次通读所有源码。
5. 进入 Agent 核心时，再读 `graph_factory.py`、`assistant.py`、`simple_agent.py` 和 CopilotKit 适配层。
6. 第一次提交选择范围小、可验证的任务，完成影响分析、对应测试和必要构建，在 PR 中说明行为变化与验证结果。

## 10. 本文的核对依据

- 架构与入口：`src/dingent/cli/cli.py`、`server/main.py`、`server/app.py`。
- 路径与配置：`core/paths.py`、`core/config.py`、`cli/assets.py`。
- 数据与权限：`core/db/models.py`、`core/db/session.py`、`server/api/dependencies.py`。
- Agent 与模型：`core/workflows/graph_factory.py`、`core/assistants/assistant_factory.py`、`core/llms/resolver.py`。
- 前端路径与 API：`ui/next.config.ts`、`ui/src/app/`、`ui/src/lib/api/server.ts`。
- 工程与测试：`pyproject.toml`、`uv.lock`、`ui/package.json`、`justfile`、`.pre-commit-config.yaml`、`.github/workflows/ci.yaml`、`tests/`。

后续修改启动方式、路径、鉴权或构建脚本时，请同步更新本说明。
