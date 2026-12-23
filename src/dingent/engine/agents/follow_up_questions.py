from __future__ import annotations

import re

from langchain_core.messages import AIMessage, SystemMessage

_FOLLOW_UP_MARKER = re.compile(r"(?m)^<!-- dingent-follow-ups:")
_FOLLOW_UP_INSTRUCTIONS = (
    "For a completed conversational answer, suggest 1 to 4 distinct, useful questions the user could ask next. "
    "Use the language of the answer. Each question should be short, grounded in the conversation, "
    "and name the topic so it still makes sense if clicked later. Follow the same safety constraints as the answer. "
    "Append the suggestions on their own final line as an HTML comment, with a JSON array of plain strings: "
    '<!-- dingent-follow-ups: ["First question?", "Second question?"] -->. '
    "Omit this comment for intermediate tool calls, agent handoffs, and answers that require an exact output format."
)


def with_follow_up_instructions(message: SystemMessage | None) -> SystemMessage:
    if message is None:
        return SystemMessage(content=_FOLLOW_UP_INSTRUCTIONS)
    content = message.content
    updated = f"{content}\n\n{_FOLLOW_UP_INSTRUCTIONS}" if isinstance(content, str) else [*content, {"type": "text", "text": _FOLLOW_UP_INSTRUCTIONS}]
    return message.model_copy(update={"content": updated})


def without_follow_up_questions(message: AIMessage) -> AIMessage:
    def strip(text: str) -> str:
        for marker in reversed(list(_FOLLOW_UP_MARKER.finditer(text))):
            suffix = text[marker.start() :].rstrip()
            if "-->" not in suffix or suffix.endswith("-->"):
                return text[: marker.start()].rstrip()
        return text

    content = message.content
    if isinstance(content, str):
        clean_content = strip(content)
        return message.model_copy(update={"content": clean_content}) if clean_content != content else message

    clean_blocks = []
    for block in content:
        if isinstance(block, str):
            clean = strip(block)
            clean_blocks.append(clean)
            if clean != block:
                break
        elif block.get("type") == "text" and isinstance(text := block.get("text"), str):
            clean = strip(text)
            clean_blocks.append({**block, "text": clean})
            if clean != text:
                break
        else:
            clean_blocks.append(block)
    return message.model_copy(update={"content": clean_blocks}) if clean_blocks != content else message
