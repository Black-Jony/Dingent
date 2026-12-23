from __future__ import annotations

from langchain_core.messages import AIMessage, SystemMessage

from dingent.engine.agents.follow_up_questions import with_follow_up_instructions, without_follow_up_questions


def test_follow_up_instructions_preserve_the_agents_system_prompt() -> None:
    original = SystemMessage(content="Explain mathematics in plain language.")
    enriched = with_follow_up_instructions(original)
    assert isinstance(enriched.content, str)
    assert enriched.content.startswith("Explain mathematics in plain language.")
    assert "1 to 4" in enriched.content
    assert "<!-- dingent-follow-ups:" in enriched.content
    assert original.content == "Explain mathematics in plain language."


def test_follow_up_metadata_is_excluded_from_the_history_sent_to_the_model() -> None:
    answer = "A limit describes what a function approaches."
    comment = '<!-- dingent-follow-ups: ["What is a one-sided limit?"] -->'
    message = AIMessage(content=[{"type": "text", "text": f"{answer}\n\n{comment}"}], id="answer")

    clean = without_follow_up_questions(message)

    assert clean.id == "answer"
    assert clean.text == answer
    assert comment in message.text
