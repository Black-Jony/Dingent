from __future__ import annotations

import json
from typing import Annotated, Any, Literal

import aiohttp
from fastapi import APIRouter, Depends, HTTPException
from fastmcp.exceptions import ToolError
from pydantic import BaseModel, ConfigDict, Field
from sqlmodel import col, select

from dingent.core.db.models import Assistant, AssistantPluginLink, Plugin
from dingent.core.plugins.plugin_manager import PluginManager
from dingent.engine.agents.ewas import DATAHUB_TOOLS, EWAS_TOOLS, LIMIT_TOOLS, PAGE_SIZE, PROBES, TRAIT_DISEASE, ewas_display
from dingent.server.api.dependencies import CurrentWorkspaceAllowGuest, DbSession, get_plugin_manager

router = APIRouter(prefix="/ewas", tags=["frontend"])


class ProbeProfileRequest(BaseModel):
    probe: str = Field(pattern=r"^cg[0-9]{8}$")
    kind: Literal["baseline", "disease", "survival"]
    code: str = Field(default="c1", pattern=r"^(c([1-9]|[12][0-9]|3[0-9])|d([1-9]|1[0-9]|2[0-8]))$")


@router.post("/probe-profile")
async def probe_profile(request: ProbeProfileRequest, _workspace: CurrentWorkspaceAllowGuest) -> dict[str, Any]:
    kind, probe, code = request.kind, request.probe, request.code
    if kind == "survival" and not code.startswith("c"):
        return {"data": None}
    if kind == "baseline":
        path = "datahub/exploration/probe_450k_list"
        params = {"probeId": probe, "limit": "1", "offset": "0"}
        for key in ("tauHyper", "tauHypo", "raceHyper", "raceHypo", "age", "sex"):
            params[key + "Min"] = "-1" if key in ("age", "sex") else "0"
            params[key + "Max"] = "1"
    else:
        path = f"proxy/probe/{kind}"
        params = {"id": probe, "disease": f"{kind}_{code}"}
    try:
        async with (
            aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20)) as session,
            session.get(f"https://ngdc.cncb.ac.cn/ewas/{path}", params=params, allow_redirects=False) as response,
        ):
            response.raise_for_status()
            data = await response.json(content_type=None)
            if isinstance(data, str):
                data = json.loads(data)
        if kind == "baseline":
            data = next((row for row in data["content"] if row["probeId"] == probe), None)
        return {"data": data or None}
    except TimeoutError as exc:
        raise HTTPException(504, "EWAS profile timed out") from exc
    except (aiohttp.ClientError, ValueError, TypeError, KeyError) as exc:
        raise HTTPException(502, "EWAS profile unavailable") from exc


class EwasQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    tool: str = Field(max_length=100)
    query: dict[str, Any]
    page: int = Field(strict=True, ge=1, le=214748364)


async def _legacy_page(tool: str, query: dict[str, Any], offset: int) -> dict[str, Any]:
    # These two MCP tools always request the entire dataset. Use their fixed public
    # endpoints and already resolved trait to avoid downloading it on every click.
    trait = query.get("canonical_trait", "")
    gene = query.get("gene", "")
    if not isinstance(trait, str) or not isinstance(gene, str) or not (trait or (tool == PROBES and gene)):
        raise HTTPException(422, "Missing EWAS filter")
    if tool == PROBES:
        path = "browse/association"
        params = [("order", "asc"), ("gene", gene), ("limit", str(PAGE_SIZE))]
        if trait:
            params.extend([("traitList", trait), ("traitList", "")])
    else:
        path = "browseMR/causality_trait_trait"
        params = [("exposure", trait), ("outcome", trait), ("size", str(PAGE_SIZE))]
    params.append(("offset", str(offset)))
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=30)) as session:
        async with session.get(f"https://ngdc.cncb.ac.cn/ewas/{path}", params=params) as response:
            response.raise_for_status()
            return await response.json()


@router.post("/query")
async def query_ewas(
    request: EwasQuery, workspace: CurrentWorkspaceAllowGuest, session: DbSession, manager: Annotated[PluginManager, Depends(get_plugin_manager)]
) -> dict[str, Any]:
    tool = request.tool
    if tool not in EWAS_TOOLS:
        raise HTTPException(422, "Unknown EWAS tool")
    plugin = "Ewas_datahub" if tool in DATAHUB_TOOLS else "Ewas_atlas"
    links = session.exec(
        select(AssistantPluginLink)
        .join(Assistant, col(Assistant.id) == col(AssistantPluginLink.assistant_id))
        .join(Plugin, col(Plugin.id) == col(AssistantPluginLink.plugin_id))
        .where(Assistant.workspace_id == workspace.id, Plugin.registry_id == plugin, col(Assistant.enabled).is_(True), col(AssistantPluginLink.enabled).is_(True))
    )
    if not any(all(config.get("name") != tool or config.get("enabled", True) for config in link.tool_configs) for link in links):
        raise HTTPException(403, "EWAS tool unavailable in this workspace")

    offset = (request.page - 1) * PAGE_SIZE
    args = {key: value for key, value in request.query.items() if key not in {"offset", "limit", "size"}}
    try:
        if tool in {PROBES, TRAIT_DISEASE}:
            data = await _legacy_page(tool, args, offset)
        else:
            args["offset"] = offset
            args["limit" if tool in LIMIT_TOOLS else "size"] = PAGE_SIZE
            runtime = await manager.get_or_create_runtime(plugin)
            async with runtime.mcp_client as client:
                result = await client.call_tool(tool, arguments=args)
                data = result.structured_content
    except TimeoutError as exc:
        raise HTTPException(504, "EWAS request timed out") from exc
    except (aiohttp.ClientError, ToolError, ValueError, RuntimeError) as exc:
        raise HTTPException(502, "EWAS query failed") from exc

    display = ewas_display(tool, {"offset": offset}, data) if isinstance(data, dict) else None
    if display is None:
        raise HTTPException(502, "Invalid EWAS response")
    return display["result"]
