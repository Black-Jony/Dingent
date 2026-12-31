from __future__ import annotations

import json
from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastmcp import Client, FastMCP
from fastmcp.exceptions import ToolError
from langchain_core.tools import tool

DEFAULT_TIMEZONE = "Asia/Shanghai"
TIME_RULE = (
    "需要当前日期、时间、星期或计算相对日期时，每轮重新调用 get_current_time，不猜测或沿用历史时间。"
    "未指定时区默认北京时间（Asia/Shanghai），回答注明时区。只问时间时无需查询数据库。"
)

time_server = FastMCP("EWAS Clock")


@time_server.tool(name="get_current_time")
async def read_clock(timezone: str = DEFAULT_TIMEZONE) -> dict[str, str]:
    """Read the current date, time and weekday in an IANA time zone."""
    try:
        zone = ZoneInfo(timezone)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ToolError("Unknown time zone. Use an IANA name such as Asia/Shanghai, America/New_York or UTC.") from exc
    now = datetime.now(zone)
    return {"timezone": timezone, "datetime": now.isoformat(timespec="seconds"), "weekday": now.strftime("%A")}


@tool
async def get_current_time(timezone: str = DEFAULT_TIMEZONE) -> str:
    """Get the current date, time, UTC offset and weekday. Use an IANA timezone, default Asia/Shanghai (Beijing)."""
    async with Client(time_server) as client:
        result = await client.call_tool("get_current_time", {"timezone": timezone})
        return json.dumps(result.data)


get_current_time.metadata = {"dingent_auto_table": False}
