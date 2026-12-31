import type { Message } from "@ag-ui/core";

function prepareTurn(messages: Message[], isRunning: boolean): Message[] {
  const published = messages.filter((message) => {
    if (message.role !== "activity") return false;
    const parts = Array.isArray(message.content)
      ? message.content
      : [message.content];
    return parts.some(
      (part) => part?.type === "gwh-search" || part?.type === "ewas-search",
    );
  });
  if (!published.length) return messages;
  const ids = new Set(published.map((message) => message.id));
  // Only defer backend-published activities until the answer finishes.
  // Query selection, deduplication and publication belong to the backend.
  return [
    ...messages.filter((message) => !ids.has(message.id)),
    ...(!isRunning ? published : []),
  ];
}

export function prepareGwhMessages(
  messages: Message[],
  isRunning: boolean,
): Message[] {
  const displayed: Message[] = [];
  let turn: Message[] = [];
  for (const message of messages) {
    if (message.role === "user" && turn.length) {
      displayed.push(...prepareTurn(turn, false));
      turn = [];
    }
    turn.push(message);
  }
  displayed.push(...prepareTurn(turn, isRunning));
  return displayed;
}
