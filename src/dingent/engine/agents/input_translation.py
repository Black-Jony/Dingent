from __future__ import annotations

from typing import Any

import aiohttp
from langchain_core.messages import HumanMessage
from loguru import logger

TRANSLATION_URL = "http://192.168.123.9:13000/translate"


async def translate_texts(texts: list[str]) -> list[str]:
    body = {"source_lang": "auto", "target_lang": "en_XX", "texts": texts, "max_length": 64}
    try:
        async with (
            aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=3)) as session,
            session.post(TRANSLATION_URL, json=body, allow_redirects=False) as response,
        ):
            if 200 <= response.status < 300:
                payload = await response.json(content_type=None)
                if isinstance(payload, dict):
                    payload = payload.get("translations", payload.get("translated_texts", payload.get("data")))
                if isinstance(payload, list) and len(payload) == len(texts) and all(isinstance(item, str) and item.strip() for item in payload):
                    return payload
            logger.warning("Input translation failed or returned invalid data (HTTP {}), using original text", response.status)
    except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
        logger.warning("Input translation unavailable ({}), using original text", type(exc).__name__)
    return texts


async def translate_question(message: HumanMessage, cache: dict[str, Any]) -> HumanMessage:
    content = message.content
    blocks: list[str | dict[str, Any]] = [content] if isinstance(content, str) else list(content)
    texts: list[str] = []
    indices: list[int] = []
    for index, block in enumerate(blocks):
        text = block if isinstance(block, str) else block.get("text") if block.get("type") == "text" else None
        if isinstance(text, str) and text.strip():
            indices.append(index)
            texts.append(text)
    if not texts:
        return message
    # Keep both success and fallback scoped to this run, including tool calls and handoffs.
    if "result" not in cache:
        cache["source"] = texts
        cache["result"] = await translate_texts(texts)
    if cache["source"] != texts or cache["result"] == texts:
        return message
    for index, translated in zip(indices, cache["result"], strict=True):
        original = blocks[index]
        blocks[index] = translated if isinstance(original, str) else {**original, "text": translated}
    return message.model_copy(update={"content": blocks[0] if isinstance(content, str) else blocks})
