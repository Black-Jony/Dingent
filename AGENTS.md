# Dingent Agentic Coding Instructions (AGENTS.md)

This document provides core system instructions for AI coding agents operating within the Dingent repository. Follow these guidelines rigorously to ensure consistency, correct tool usage, and safe operations.

## 1. Project Context & Architecture

On branch `dingent-resource-v2_ewasplatform`, the project uses only the `ewas` workflow. Its sole assistant is `ewas`, with exactly two plugins, `Ewas_atlas` and `Ewas_datahub`. Use this scope for implementation and testing on this branch. The assistant instructions are documented in `docs/ewas-assistant.md` and loaded from the assistant configuration at runtime.

Dingent is a cross-platform AI agent framework.
- **Backend:** Python (FastAPI, LangGraph, SQLModel, Loguru, Typer CLI). Located under `src/dingent/`.
- **Frontend:** Node.js / React / Next.js. Located in the `ui/` directory.
- **Package Manager:** `uv` for Python (see `pyproject.toml`, `uv.lock`), `bun` for frontend.
- **Task Runner:** `just` (see `justfile`).

## 2. Environment & Commands

### Prerequisites
- Python >= 3.12, < 3.14 (Target is Python 3.13)
- `uv` for Python dependency management
- `bun` for Frontend dependency management
- `just` command runner

### Build & Run
- **Frontend Build:** `just _build-ui` or `cd ui/ && bun install && bun run build`
- **Full Assembly:** `just build`
- **CLI Execution:** Use `dingent run` or `uv run dingent` to launch.

### Linting & Formatting
We use `ruff` for formatting and linting, and `basedpyright` for static type checking.
- **Format:** `uv run ruff format .` (Line length is strictly 180 characters, uses double quotes).
- **Lint:** `uv run ruff check . --fix`
- **Type Check:** `uv run basedpyright`
- **Pre-commit:** Always ensure hooks pass (`uv run pre-commit run --all-files`).

### Testing
We use `pytest` with `pytest-asyncio` for the backend.
- **Run all tests:** `uv run pytest`
- **Run tests in a specific directory:** `uv run pytest tests/`
- **Run a single test file:** `uv run pytest tests/path_to_test.py`
- **Run a single test method (Crucial for fast feedback loops):**
  `uv run pytest tests/path_to_test.py::test_function_name -v -s`
- **Coverage:** `uv run pytest --cov=src/dingent tests/`

When writing tests, place them in the `tests/` directory. Make extensive use of `pytest.mark.asyncio` for asynchronous tests. Use `pytest-mock` for mocking instead of `unittest.mock`.

## 3. Python Code Style Guidelines

### 3.1. General Formatting & Syntax
- Target **Python 3.13** syntax.
- File headers typically include `from __future__ import annotations`.
- Line length limit is **180**.
- Docstrings: Use standard formats. Ruff format is enabled for docstrings (line length 20 inside docstrings).
- Never perform function calls in argument defaults (`B008` is ignored in Ruff config, but prefer strict default boundaries anyway).

### 3.2. Types & Annotations
- Use strict and exhaustive type hinting for all function arguments and return types.
- Use built-in types (`list`, `dict`) rather than `typing` module equivalents (`List`, `Dict`) per modern Python standards.
- Use `Annotated` from `typing` where appropriate for dependency injection or metadata.
- `basedpyright` is configured in `standard` mode with `reportMissingImports="error"`. Do not use unknown imports or bypass type checking unnecessarily.

### 3.3. Naming Conventions
- **Classes:** `PascalCase`
- **Functions, Variables, Attributes:** `snake_case`
- **Constants:** `UPPER_SNAKE_CASE`
- **Protected/Private:** Prefix with a single underscore `_`.

### 3.4. Async Programming
- The framework is heavily asynchronous (FastAPI, LangGraph, Aiohttp).
- Use `async def` and `await` by default for I/O operations (Database, Network, File operations).
- Avoid mixing synchronous and asynchronous I/O if possible. Run blocking operations in thread pools.

### 3.5. Error Handling & Logging
- Use standard Python exceptions.
- For API endpoints, raise `HTTPException`. Note: Ruff `B904` (raising exceptions without `from e`) is explicitly ignored to allow clean `HTTPException` raises.
- Use **`loguru`** for all logging. Do NOT use the standard `logging` module.
  - Example: `from loguru import logger`

### 3.6. Imports
- Use absolute imports instead of relative imports where possible.
- Group imports logically:
  1. Standard library imports
  2. Third-party imports (e.g., `fastapi`, `langgraph`, `sqlmodel`, `loguru`)
  3. Local application imports (e.g., `from dingent.core.paths import paths`)

## 4. Frontend Code Style Guidelines (`ui/` directory)

- **Framework:** Next.js (Standalone mode), React, TypeScript.
- **Package Manager:** Use `bun`. Never use `npm`, `yarn`, or `pnpm` to add dependencies.
  - Install dependency: `cd ui && bun add <package>`
  - Build UI: `cd ui && bun run build`
- **Types:** Use strict TypeScript. Define interfaces or types for props and state.
- **Components:** Use functional components and React Hooks.
- Ensure any modifications to frontend logic can compile under `next build`.
- Deployment relies on the `.next/standalone` output (handled by `just assemble`).

## 5. Agent Operational Directives

When modifying this repository, Agents MUST adhere to the following workflow:

1. **Understand Before Modifying:**
   - Use `rg` or `grep` to find references.
   - Use `cat` or `read` to check exact file structures.
   - Verify assumptions against `pyproject.toml` and `uv.lock`.
2. **Implement Incrementally:**
   - Keep changes scoped. Do not rewrite unrelated files.
   - If editing frontend code, ensure `bun run build` succeeds.
3. **Verify Everything:**
   - Always run the linter: `uv run ruff check .`
   - Always run the formatter check: `uv run ruff format --check .`
   - Run a targeted test before calling the work complete: `uv run pytest tests/<modified_module>_test.py::test_name`
4. **Safety & Quality:**
   - Do not leave commented-out debug code (`print` or `logger.debug` statements that were only used for debugging).
   - Ensure secrets are never hardcoded in the repository.
   - Maintain the line-length (180) and formatting exactly as defined by the Ruff settings.

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **Dingent** (5951 symbols, 12271 relationships, 453 execution flows).

> Index stale? Run `node .gitnexus/run.cjs analyze --index-only` from the project root — it auto-selects an available runner. No `.gitnexus/run.cjs` yet? Bootstrap with `npx`, `bunx`, or `pnpm dlx` — e.g. `bunx gitnexus@latest analyze` (npm 11 npx crash; #1939).

## Always Do

- **MUST run impact before editing.** Use `impact({target: "symbolName", direction: "upstream"})` or `node .gitnexus/run.cjs impact "symbolName" --direction upstream --repo .`; report callers, processes, and risk. Never substitute grep for graph analysis.
- **MUST analyze graph changes before committing.** Use `detect_changes({scope: "all"})` (MCP) or `node .gitnexus/run.cjs detect-changes --scope all --repo .` (CLI fallback). `partial: true` or `truncated: true` is not a clean check — a zero means unseen, not unaffected; re-run it. For regression review: `detect_changes({scope: "compare", base_ref: "main"})` or `node .gitnexus/run.cjs detect-changes --scope compare --base-ref "main" --repo .`.
- MUST warn on HIGH/CRITICAL `risk` pre-edit; never use `riskSharedAxes` to waive a HIGH/CRITICAL `risk` warning. Compare File/symbol: MCP File omits axes; Graph-RAG expands File.
- **MUST treat `risk: UNKNOWN` as unresolved, not as low.** An empty caller set is not evidence the symbol is unused — it can also mean the callers are not resolvable by the index (plain-object property access, dynamic dispatch, cross-language calls). `impact` pairs `UNKNOWN` with a `riskNote` saying so. Confirm with a text search before treating the symbol as safe to change or delete; do not proceed on the strength of a zero.
- **MUST use `query({search_query: "concept"})` for concepts/flows, `context({name: "symbolName"})` for a named symbol, or `impact` for blast radius, on read-only callers, dependencies, imports, or execution flow.** Graph first; text search only for empty/`UNKNOWN`/literals.
- For security review, `explain({target: "fileOrSymbol"})` lists taint findings (source→sink flows; needs `analyze --pdg`).

## Never Do

- NEVER edit a function, class, or method before MCP/CLI impact analysis.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis, and never read `UNKNOWN` as an all-clear — it means the walk could not answer, which is the one verdict that requires confirming by other means.
- NEVER rename symbols with find-and-replace — use `rename` which understands the call graph.
- NEVER commit before MCP/CLI graph change analysis.

## Resources

| Resource | Use for |
| --- | --- |
| `gitnexus://repo/Dingent/context` | Codebase overview, check index freshness |
| `gitnexus://repo/Dingent/clusters` | All functional areas |
| `gitnexus://repo/Dingent/processes` | All execution flows |
| `gitnexus://repo/Dingent/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
| --- | --- |
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->
