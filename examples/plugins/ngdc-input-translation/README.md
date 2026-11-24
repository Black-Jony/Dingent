# NGDC 对话翻译

将本目录完整复制到 This is a regular MCP tool. The agent decides when to call
`translate_to_english(text)` according to its instructions and the conversation.
The tool sends `sourceLang=auto`, `targetLang=en_XX` and the supplied `text`
to NGDC and returns the translation. Dingent does not automatically translate
questions or history before calling the model.

To translate and then hand off, instruct the translation agent to call this tool
first, then call the handoff tool. The tool result becomes part of the shared
conversation. Response language remains controlled by the chat language setting.
