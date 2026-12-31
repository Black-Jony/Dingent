from typing import Any

import pytest
from langchain_core.messages import HumanMessage
from pytest_mock import MockerFixture

from dingent.engine.agents.input_translation import TRANSLATION_URL, translate_question


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("status", "payload", "expected"),
    [(200, {"translations": ["Hello"]}, "Hello"), (503, ["Hello"], "你好"), (200, {"translations": [""]}, "你好"), (200, [], "你好"), (200, TimeoutError(), "你好")],
)
async def test_translate_once_per_run(mocker: MockerFixture, status: int, payload: Any, expected: str) -> None:
    session = mocker.patch("dingent.engine.agents.input_translation.aiohttp.ClientSession")
    post = mocker.MagicMock()
    session.return_value.__aenter__.return_value.post = post
    response = post.return_value.__aenter__.return_value
    response.status = status
    response.json = mocker.AsyncMock(return_value=payload)
    if isinstance(payload, TimeoutError):
        response.json.side_effect = payload
    image = {"type": "image_url", "image_url": {"url": "https://example.org/image"}}
    message = HumanMessage(content=[{"type": "text", "text": "你好"}, image], id="question")
    cache: dict[str, Any] = {}
    for _ in range(2):
        result = await translate_question(message, cache)
        assert result.content == [{"type": "text", "text": expected}, image]
        assert result.id == message.id
    assert message.content == [{"type": "text", "text": "你好"}, image]
    assert session.call_args.kwargs["timeout"].total == 3
    post.assert_called_once_with(TRANSLATION_URL, json={"source_lang": "auto", "target_lang": "en_XX", "texts": ["你好"], "max_length": 64}, allow_redirects=False)
