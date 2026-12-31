import json
from collections.abc import Awaitable, Callable
from typing import Annotated, Any

from copilotkit import a2ui
from langchain.agents import create_agent
from langchain.agents.middleware import AgentMiddleware, ModelRequest, ModelResponse, TodoListMiddleware
from langchain.agents.middleware.todo import WRITE_TODOS_SYSTEM_PROMPT, WRITE_TODOS_TOOL_DESCRIPTION, Todo
from langchain.agents.middleware.types import ModelCallResult, ToolCallRequest
from langchain.tools import BaseTool, InjectedToolCallId, tool
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_litellm.chat_models import litellm as langchain_litellm_chat_models
from langgraph.config import get_config
from langgraph.graph.state import CompiledStateGraph
from langgraph.types import Command
from loguru import logger

from .data_tool_routing import configure_data_tools
from .ewas import EWAS_TOOLS, LIMIT_TOOLS, PAGE_SIZE, PROBES, TRAIT_DISEASE, compact_ewas_history, ewas_display, is_simple_lookup
from .follow_up_questions import with_follow_up_instructions, without_follow_up_questions
from .input_translation import translate_question
from .messages import ActivityMessage
from .query_presentation import QUERY_ARTIFACT_TYPE, make_query_artifact, show_query_results
from .response_language import normalize_response_locale, with_response_language, with_response_language_hint
from .time_mcp import TIME_RULE, get_current_time
from .tool_call_limits import PerTurnToolLimits

_ORIGINAL_CONVERT_MESSAGE_TO_DICT = langchain_litellm_chat_models._convert_message_to_dict


def _convert_message_to_dict_with_reasoning_content(message: AnyMessage) -> dict[str, Any]:
    message_dict = _ORIGINAL_CONVERT_MESSAGE_TO_DICT(message)
    content = message_dict.get("content")
    if (
        isinstance(message, SystemMessage)
        and isinstance(content, list)
        and all(
            isinstance(block, str) or (isinstance(block, dict) and block.get("type") == "text" and isinstance(block.get("text"), str) and set(block) <= {"type", "text"})
            for block in content
        )
    ):
        # Some OpenAI-compatible endpoints ignore system instructions supplied as text blocks.
        message_dict["content"] = "\n\n".join(block if isinstance(block, str) else block["text"] for block in content)
    reasoning_content = message.additional_kwargs.get("reasoning_content") if isinstance(message, AIMessage) else None
    if reasoning_content and "reasoning_content" not in message_dict:
        message_dict["reasoning_content"] = reasoning_content
    return message_dict


langchain_litellm_chat_models._convert_message_to_dict = _convert_message_to_dict_with_reasoning_content


def _format_table_value(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, dict | list):
        return json.dumps(value, ensure_ascii=False, default=str)
    return str(value)


def _plain_object_to_table_display(data: dict[str, Any]) -> list[dict[str, Any]]:
    displays: list[dict[str, Any]] = []
    remaining_items: list[tuple[str, Any]] = []

    for key, value in data.items():
        if isinstance(value, list) and value and all(isinstance(item, dict) for item in value):
            columns = list(dict.fromkeys(str(column) for item in value for column in item))
            displays.append(
                {
                    "type": "table",
                    "title": str(key).replace("_", " ").title(),
                    "columns": columns,
                    "rows": [[_format_table_value(item.get(column)) for column in columns] for item in value],
                }
            )
        else:
            remaining_items.append((str(key), value))

    if remaining_items or not displays:
        displays.append(
            {
                "type": "table",
                "title": "Results",
                "columns": ["Property", "Value"],
                "rows": [[key, _format_table_value(value)] for key, value in remaining_items],
            }
        )

    return displays


def _structured_data_model_text(data: dict[str, Any], limit: int = 16000) -> str:
    lines: list[str] = []
    remaining = limit

    def append_line(line: str) -> bool:
        nonlocal remaining
        separator_length = 1 if lines else 0
        available = remaining - separator_length
        if available <= 0:
            return False
        if len(line) > available:
            clipped = line[:available]
            if available >= 3:
                clipped = f"{line[: available - 3]}..."
            lines.append(clipped)
            remaining = 0
            return False
        lines.append(line)
        remaining -= len(line) + separator_length
        return True

    for key, value in data.items():
        if isinstance(value, list):
            if not append_line(f"{key}: {len(value)} records"):
                break
            if value and all(isinstance(item, dict) for item in value):
                for item in value:
                    rendered = "; ".join(f"{item_key}={_format_table_value(item_value)}" for item_key, item_value in item.items())
                    if not append_line(f"- {rendered}"):
                        break
            elif value:
                append_line(f"- {_format_table_value(value)}")
        elif isinstance(value, dict):
            append_line(f"{key}: {_format_table_value(value)}")
        else:
            append_line(f"{key}: {_format_table_value(value)}")

        if remaining <= 0:
            break

    return "\n".join(lines)


def _is_generic_property_display(display: Any) -> bool:
    if not isinstance(display, dict):
        return False
    table = display.get("association_table")
    return isinstance(table, dict) and table.get("columns") == ["Property", "Value"]


def _model_text_with_structured_data(model_text: Any, data: Any) -> Any:
    if not isinstance(data, dict) or not data:
        return model_text

    summary = _structured_data_model_text(data)
    existing = str(model_text or "").strip()
    if not summary:
        return existing
    if len(existing) >= 1000:
        return existing
    return f"{existing}\n\nStructured result:\n{summary}".strip()


def _parse_json_object(value: Any) -> dict[str, Any]:
    if isinstance(value, dict):
        return value

    candidates: list[str] = []
    if isinstance(value, str):
        candidates.append(value)
    elif isinstance(value, list):
        for block in value:
            if isinstance(block, str):
                candidates.append(block)
            elif isinstance(block, dict):
                text = block.get("text")
                if isinstance(text, str):
                    candidates.append(text)

    for candidate in candidates:
        if not candidate.strip():
            continue
        try:
            parsed = json.loads(candidate)
        except (json.JSONDecodeError, TypeError):
            continue
        if isinstance(parsed, dict):
            return parsed

    return {}


def _extract_tool_data(content: Any, artifact: Any) -> dict[str, Any]:
    if isinstance(artifact, dict):
        data = _parse_json_object(artifact.get("structured_content"))
        if data:
            return data

    # Older plugins return their structured payload as JSON text instead of
    # MCP structured content. Keep accepting that protocol during migration.
    return _parse_json_object(content)


def mcp_artifact_to_agui_display(
    tool_name: str,
    query_args: dict[str, Any],
    surface_base_id: str | list[str],
    artifact: dict[str, Any] | list[dict[str, Any]],
    update_data: bool = False,
) -> list[dict[str, Any]]:
    if not isinstance(artifact, list):
        return [artifact]
    agui_display: dict[str, Any] = {"a2ui_operations": [], "surfaceId": None}
    display_messages: list[dict[str, Any]] = []

    if isinstance(surface_base_id, list):
        if len(surface_base_id) != len(artifact):
            raise ValueError("Surface base ID and artifact length mismatch")

    for i, item in enumerate(artifact):
        surface_id = f"{surface_base_id}-{i}" if isinstance(surface_base_id, str) else surface_base_id[i]
        agui_display["surfaceId"] = surface_id

        type_ = item.get("type")
        if type_ == "genbase-search":
            display_messages.append(item)
            continue
        if update_data:
            operations = [a2ui.update_data_model(surface_id, _build_table_data(item, query_args))]
            agui_display["a2ui_operations"].extend(json.loads(a2ui.render(operations))["a2ui_operations"])
            break

        if type_ in {"markdown", "text"}:
            display_messages.append(
                {
                    "type": "markdown",
                    "title": str(item.get("title") or "Result"),
                    "content": str(item.get("content") or ""),
                }
            )
            continue

        elif type_ == "table":
            components = _build_table_components(tool_name, query_args, item)
            data = _build_table_data(item, query_args)
        else:
            continue

        operations = [a2ui.create_surface(surface_id), a2ui.update_components(surface_id, components), a2ui.update_data_model(surface_id, data)]
        agui_display["a2ui_operations"].extend(json.loads(a2ui.render(operations))["a2ui_operations"])

    if agui_display["a2ui_operations"]:
        display_messages.append(agui_display)

    return display_messages


def _build_table_components(tool_name: str, query_args: dict[str, Any], item: dict[str, Any]) -> list[dict[str, Any]]:
    columns = [str(column) for column in item.get("columns", [])]
    rows = _table_rows_to_records(columns, item.get("rows", []))
    title = str(item.get("title") or "Table Data")
    page_number = int(query_args.get("page", 1))

    components: list[dict[str, Any]] = [
        {"id": "root", "component": "Column", "children": ["tableTitle", "tableHeader", *[f"row_{idx}" for idx in range(len(rows))], "paginationRow"], "align": "stretch"},
        {"id": "tableTitle", "component": "Text", "text": title, "variant": "h3"},
        {"id": "tableHeader", "component": "Row", "children": [f"header_{idx}" for idx in range(len(columns))], "justify": "spaceBetween", "align": "center"},
        {"id": "paginationRow", "component": "Row", "children": ["prevBtn", "pageInfo", "nextBtn"], "justify": "center", "align": "center"},
        {"id": "prevBtn", "component": "Button", "child": "prevBtnText", "action": {"event": {"name": tool_name, "context": {"query_args": {**query_args, "page": page_number}}}}},
        {"id": "prevBtnText", "component": "Text", "text": "Previous"},
        {"id": "pageInfo", "component": "Text", "text": f"Page {page_number}", "variant": "caption"},
        {
            "id": "nextBtn",
            "component": "Button",
            "child": "nextBtnText",
            "action": {"event": {"name": tool_name, "context": {"query_args": {**query_args, "page": page_number + 2}}}},
        },
        {"id": "nextBtnText", "component": "Text", "text": "Next"},
    ]

    for idx, column in enumerate(columns):
        components.append({"id": f"header_{idx}", "component": "Text", "text": column, "variant": "caption"})

    for row_idx, row in enumerate(rows):
        row_child_ids = []
        for col_idx, column in enumerate(columns):
            cell_id = f"row_{row_idx}_cell_{col_idx}"
            row_child_ids.append(cell_id)
            components.append({"id": cell_id, "component": "Text", "text": str(row.get(column, ""))})
        components.append({"id": f"row_{row_idx}", "component": "Row", "children": row_child_ids, "justify": "spaceBetween", "align": "center"})

    return components


def _build_table_data(item: dict[str, Any], query_args: dict[str, Any]) -> dict[str, Any]:
    columns = [str(column) for column in item.get("columns", [])]
    page_number = int(query_args.get("page", 1))
    return {
        "title": str(item.get("title") or "Table Data"),
        "columns": columns,
        "rows": _table_rows_to_records(columns, item.get("rows", [])),
        "pageInfo": f"Page {page_number}",
        "isFirstPage": page_number <= 1,
        "isLastPage": False,
    }


def _table_rows_to_records(columns: list[str], rows: list[list[str | int | Any]]) -> list[dict[str, Any]]:
    return [dict(zip(columns, row_data, strict=False)) for row_data in rows]


def _normalize_openai_content_blocks(message: AnyMessage) -> AnyMessage:
    content = message.content
    if not isinstance(content, list):
        return message

    normalized_content: list[Any] = []
    reasoning_content: list[str] = []
    changed = False
    for block in content:
        if isinstance(block, str):
            changed = True
            if block.strip():
                normalized_content.append({"type": "text", "text": block})
        elif isinstance(block, dict) and block.get("type") == "thinking":
            changed = True
            thinking_text = block.get("thinking") or block.get("text") or block.get("content")
            if isinstance(thinking_text, str) and thinking_text.strip():
                reasoning_content.append(thinking_text)
        else:
            normalized_content.append(block)

    if not changed:
        return message
    update: dict[str, Any] = {"content": normalized_content or ""}
    if isinstance(message, AIMessage) and reasoning_content and not message.additional_kwargs.get("reasoning_content"):
        update["additional_kwargs"] = {**message.additional_kwargs, "reasoning_content": "\n".join(reasoning_content)}
    return message.model_copy(update=update)


def _message_type_counts(messages: list[AnyMessage]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for message in messages:
        message_type = getattr(message, "type", type(message).__name__)
        counts[message_type] = counts.get(message_type, 0) + 1
    return counts


def _with_atlas_attribution(system: SystemMessage, messages: list[AnyMessage]) -> SystemMessage:
    # Wrapped tool results may retain only the call ID, without the tool name.
    completed: set[str] = set()
    for message in reversed(messages):
        if isinstance(message, HumanMessage):
            break
        if isinstance(message, ToolMessage):
            completed.add(message.tool_call_id)
            names = [message.name, message.artifact.get("source") if isinstance(message.artifact, dict) else None]
        elif isinstance(message, AIMessage):
            names = [call["name"] for call in message.tool_calls if call.get("id") in completed]
        else:
            continue
        if any(isinstance(name, str) and (name == PROBES or name.startswith("ewas_atlas_")) for name in names):
            instruction = (
                "Start the final answer exactly once with “基于ewas atlas整合的文献知识，” followed immediately by the answer, even for count-only queries. "
                "For non-Chinese answers, translate this opening into the selected response language, keeping EWAS Atlas as the source. "
                "Distinguish other sources and report failed or empty searches accurately."
            )
            content = system.content
            updated = f"{content}\n\n{instruction}" if isinstance(content, str) else [*content, {"type": "text", "text": instruction}]
            return system.model_copy(update={"content": updated})
    return system


class DingMiddleware(AgentMiddleware):
    async def awrap_model_call(
        self,
        request: ModelRequest,
        handler: Callable[[ModelRequest], Awaitable[ModelResponse]],
    ) -> ModelCallResult:
        model = getattr(request, "model", None)
        model_id = getattr(model, "model_name", None) or getattr(model, "model", None)
        simple = any(getattr(item, "name", None) in EWAS_TOOLS for item in getattr(request, "tools", [])) and is_simple_lookup(request.messages)
        all_messages = compact_ewas_history(request.messages) if simple else request.messages
        filtered_messages: list[AnyMessage] = [
            _normalize_openai_content_blocks(without_follow_up_questions(msg) if isinstance(msg, AIMessage) else msg)
            for msg in all_messages
            if isinstance(msg, SystemMessage | HumanMessage | AIMessage | ToolMessage)
        ]
        model_settings = {**request.model_settings, "parallel_tool_calls": False}
        if simple and model_id in ("openai/deepseek-flash", "deepseek-flash"):
            configured = {**(getattr(model, "model_kwargs", None) or {}), **model_settings}
            if not {"thinking", "reasoning_effort", "reasoning", "extra_body"}.intersection(configured):
                model_settings["extra_body"] = {"thinking": {"type": "disabled"}}
        logger.info(
            "Agent model call started: input_messages={}, filtered_messages={}, message_types={}, parallel_tool_calls={}",
            len(all_messages),
            len(filtered_messages),
            _message_type_counts(filtered_messages),
            model_settings["parallel_tool_calls"],
        )
        system_message = with_follow_up_instructions(getattr(request, "system_message", None))
        system_message = _with_atlas_attribution(system_message, filtered_messages)
        request = request.override(messages=filtered_messages, model_settings=model_settings, system_message=system_message)
        try:
            configurable = get_config().get("configurable", {})
        except RuntimeError:
            configurable = {}
        response_locale = normalize_response_locale(configurable.get("response_locale"))
        translation = configurable.get("input_translation")
        if response_locale or isinstance(translation, dict):
            for index in range(len(filtered_messages) - 1, -1, -1):
                message = filtered_messages[index]
                if isinstance(message, HumanMessage):
                    if isinstance(translation, dict):
                        message = await translate_question(message, translation)
                    filtered_messages[index] = with_response_language_hint(message, response_locale) if response_locale else message
                    break
            if response_locale:
                system_message = with_response_language(system_message, response_locale)
            request = request.override(messages=filtered_messages, system_message=system_message)
        try:
            result = await handler(request)
        except Exception:
            logger.exception("Agent model call failed: filtered_messages={}, message_types={}", len(filtered_messages), _message_type_counts(filtered_messages))
            raise

        logger.info("Agent model call completed: result_type={}", type(result).__name__)

        return result

    async def awrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], Awaitable[ToolMessage | Command[Any]]],
    ) -> ToolMessage | Command[Any]:
        tool_call = request.tool_call
        tool_call_id = tool_call.get("id") or "unknown_tool_call_id"
        tool_name = request.tool.name if request.tool else "tool"
        tool_args = tool_call.get("args", {})
        simple = tool_name in EWAS_TOOLS and is_simple_lookup(request.state.get("messages", []))
        if simple and tool_name not in {PROBES, TRAIT_DISEASE} and not tool_args.get("offset"):
            page_key = "limit" if tool_name in LIMIT_TOOLS else "size"
            size = tool_args.get(page_key, PAGE_SIZE + 1)
            if isinstance(size, int) and size > PAGE_SIZE and request.tool and page_key in request.tool.args:
                tool_args = {**tool_args, page_key: PAGE_SIZE}
                request = request.override(tool_call={**tool_call, "args": tool_args})
        logger.info(
            "Agent tool call started: tool_name={}, tool_call_id={}, arg_keys={}",
            tool_name,
            tool_call_id,
            sorted(tool_args) if isinstance(tool_args, dict) else [],
        )

        try:
            result = await handler(request)

            # --- 分支 A: 处理 ToolMessage ---
            if isinstance(result, ToolMessage):
                if result.status == "error" and (tool_name in EWAS_TOOLS or tool_name.endswith(("search_genbase", "search_gwh_assemblies"))):
                    return result
                content = result.content
                artifact: dict[str, Any] | list[dict[str, Any]] | None = None
                data = _extract_tool_data(content, result.artifact)

                if result.status != "error" and (ewas := ewas_display(tool_name, tool_args, data)):
                    artifact, model_text = make_query_artifact(
                        source=tool_name,
                        query=tool_args,
                        data=ewas["result"],
                        summary={k: v for k, v in data.items() if k.startswith("canonical_") or k in {"total", "trait_resolutions"}}
                        if simple and not tool_args.get("offset")
                        else {"total": data["total"], "summary": _structured_data_model_text(data)},
                        displays=[ewas],
                        auto_publish=True,
                    )
                elif tool_name.endswith("search_genbase") and isinstance(data.get("data"), dict) and data["data"].get("source") == "GenBase":
                    payload = data["data"]
                    display = {"type": "genbase-search", "title": f"GenBase · {payload['data_type']}", "result": payload, "sort_rule": tool_args.get("sort_rule", "desc")}
                    artifact, model_text = make_query_artifact(
                        source="GenBase",
                        query={"term": payload["term"], "data_type": payload["data_type"], "filters": payload.get("filters", {}), "sort_rule": tool_args.get("sort_rule", "desc")},
                        data=payload,
                        summary={key: value for key, value in payload.items() if key != "items"},
                        displays=[display],
                        query_id=data.get("query_id"),
                        auto_publish=True,
                    )
                elif tool_name.endswith("search_gwh_assemblies") and all(key in data for key in ("totalHits", "length", "page", "data")):
                    artifact, model_text = make_query_artifact(
                        source="GWH",
                        query=tool_args,
                        data=data,
                        summary={key: value for key, value in data.items() if key != "data"},
                        displays=[{"type": "gwh-search", "title": "GWH", "result": data, "query": tool_args}],
                        auto_publish=True,
                    )
                elif data.get("type") == "query-result" and isinstance(data.get("summary"), dict) and isinstance(data.get("display", []), list):
                    artifact, model_text = make_query_artifact(
                        source=tool_name, query=tool_args, data=data.get("data"), summary=data["summary"], displays=data.get("display", []), query_id=data.get("query_id")
                    )
                elif isinstance(data, dict) and "display" in data:
                    display = data.get("display")
                    if isinstance(display, dict | list):
                        artifact = display
                    payload = data.get("data")
                    model_text = data.get("model_text", content)
                    if _is_generic_property_display(display) and isinstance(payload, dict):
                        artifact = _plain_object_to_table_display(payload)
                        model_text = _model_text_with_structured_data(model_text, payload)
                elif isinstance(data, dict) and data and "model_text" not in data:
                    metadata = getattr(request.tool, "metadata", None) or {}
                    if metadata.get("dingent_auto_table", True):
                        artifact = _plain_object_to_table_display(data)
                    model_text = _structured_data_model_text(data)
                elif isinstance(data, dict) and "model_text" in data:
                    model_text = data.get("model_text", content)
                else:
                    model_text = content

                # Legacy display payloads and automatically adapted JSON are candidates, never immediate UI events.
                if artifact and not (isinstance(artifact, dict) and artifact.get("type") == QUERY_ARTIFACT_TYPE):
                    display = mcp_artifact_to_agui_display(tool_name, tool_args, tool_call_id, artifact)
                    artifact, model_text = make_query_artifact(source=tool_name, query=tool_args, data=data, summary={"summary": model_text}, displays=display)

                # 构建消息列表
                collected_messages: list = [ToolMessage(content=model_text, tool_call_id=tool_call_id, artifact=artifact)]

                if isinstance(artifact, dict) and artifact.get("auto_publish"):
                    collected_messages.append(ActivityMessage(id=f"{tool_call_id}:activity", content=artifact["displays"]))
                elif artifact and not (isinstance(artifact, dict) and artifact.get("type") == QUERY_ARTIFACT_TYPE):
                    agui_display = mcp_artifact_to_agui_display(
                        tool_name=tool_name,
                        query_args=tool_call.get("args", {}),
                        surface_base_id=tool_call_id,
                        artifact=artifact,
                    )
                    collected_messages.append(ActivityMessage(id=f"{tool_call_id}:activity", content=agui_display))

                logger.info(
                    "Agent tool call completed: tool_name={}, tool_call_id={}, result_type=ToolMessage, has_artifact={}, emitted_messages={}",
                    tool_name,
                    tool_call_id,
                    bool(artifact),
                    len(collected_messages),
                )
                return Command(update={"messages": collected_messages})

            # --- 分支 B: 处理 Command ---
            elif isinstance(result, Command):
                # 如果是 Graph 更新，不需要追加全部历史消息，LangGraph 的 add_messages reducer 会自动处理追加。
                # 之前在这里直接使用 append 会导致 state 原地突变并在多轮对话中引起无限复制消息的问题。
                update = result.update if isinstance(result.update, dict) else {}
                logger.info(
                    "Agent tool call completed: tool_name={}, tool_call_id={}, result_type=Command, update_keys={}",
                    tool_name,
                    tool_call_id,
                    sorted(update),
                )
                return result

            else:
                raise ValueError(f"Unsupported result type: {type(result)}")

        except Exception as e:
            logger.exception("Agent tool call failed: tool_name={}, tool_call_id={}", tool_name, tool_call_id)
            return Command(update={"messages": [ToolMessage(content=f"Execution Error: {str(e)}", tool_call_id=tool_call_id, status="error")]})


class JsonTodoListMiddleware(TodoListMiddleware):
    """
    A subclass of TodoListMiddleware that ensures the `write_todos` tool
    returns a valid JSON string result, fixing frontend parsing issues.
    """

    def __init__(
        self,
        *,
        system_prompt: str = WRITE_TODOS_SYSTEM_PROMPT,
        tool_description: str = WRITE_TODOS_TOOL_DESCRIPTION,
    ) -> None:
        # 初始化父类
        super().__init__(system_prompt=system_prompt, tool_description=tool_description)

        # 重新定义 write_todos 工具，覆盖父类的实现
        @tool(description=self.tool_description)
        def write_todos(todos: list[Todo], tool_call_id: Annotated[str, InjectedToolCallId]) -> Command[Any]:
            """Create and manage a structured task list for your current work session."""

            return Command(
                update={
                    "todos": todos,
                    "messages": [
                        ToolMessage(
                            f"Updated todo list to {todos}",
                            tool_call_id=tool_call_id,
                            name="write_todos",
                        )
                    ],
                }
            )

        # 将覆盖后的工具赋值给 self.tools
        self.tools = [write_todos]


middleware = [DingMiddleware(), JsonTodoListMiddleware()]


def build_simple_react_agent(
    name: str,
    llm: BaseChatModel,
    tools: list[BaseTool],
    system_prompt: str | None = None,
    debug: bool = False,
) -> CompiledStateGraph:
    logger.info("Building simple react agent: name={}, tool_count={}, has_system_prompt={}", name, len(tools), bool(system_prompt))
    tools, system_prompt = configure_data_tools(tools, system_prompt)
    if name == "ewas" and not any(item.name == get_current_time.name for item in tools):
        tools = [*tools, get_current_time]
        system_prompt = f"{system_prompt or ''}\n\n{TIME_RULE}".strip()
    if tools and not any(item.name == "show_query_results" for item in tools):
        tools = [*tools, show_query_results]
    agent_middleware = list(middleware)
    if any((item.metadata or {}).get("dingent_max_calls_per_turn") for item in tools):
        agent_middleware.insert(0, PerTurnToolLimits(tools))
    agent = create_agent(
        model=llm,
        tools=tools,
        system_prompt=system_prompt,
        middleware=agent_middleware,
        debug=debug,
    )
    agent.name = name
    return agent
